/**
 * The "world" half of the facade: read-only workspace views and the
 * deterministic command gate.
 *
 * Everything here is recorded by the runtime around it (see runtime.ts), so the
 * functions stay pure effects. Caps reject instead of truncating (PRD FR-236):
 * a script either sees the whole view or gets an error it can catch.
 */
import { spawn } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
export const FILES_GLOB_CAP = 2000;
export const FILES_READ_CAP = 1024 * 1024;
export const GREP_MATCH_CAP = 2000;
export const GREP_BYTES_CAP = 256 * 1024;
export const GIT_DIFF_CAP = 512 * 1024;
export const WORLD_OUTPUT_CAP = 16 * 1024 * 1024;
const SKIP_DIRS = new Set(['node_modules', '.git', '.dsh-workflows']);
export class WorldCapError extends Error {
    cap;
    constructor(message, cap) {
        super(message);
        this.name = 'WorldCapError';
        this.cap = cap;
    }
}
/** Resolve a workspace-relative path and refuse anything escaping the workspace. */
export function resolveInside(workspace, path) {
    const root = resolve(workspace);
    const absolute = isAbsolute(path) ? resolve(path) : resolve(root, path);
    const rel = relative(root, absolute);
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
        if (rel === '')
            return absolute;
        throw new Error(`路径逃出工作区：${path}`);
    }
    return absolute;
}
export function toWorkspacePath(workspace, absolute) {
    return relative(resolve(workspace), absolute).split(sep).join('/');
}
/** Translate a glob (`*`, `**`, `?`, `{a,b}`) into an anchored RegExp. */
export function globToRegExp(glob) {
    let out = '';
    for (let i = 0; i < glob.length; i++) {
        const char = glob[i];
        if (char === '*') {
            if (glob[i + 1] === '*') {
                i++;
                if (glob[i + 1] === '/')
                    i++;
                out += '(?:.*/)?';
            }
            else {
                out += '[^/]*';
            }
        }
        else if (char === '?') {
            out += '[^/]';
        }
        else if (char === '{') {
            const close = glob.indexOf('}', i);
            if (close === -1)
                out += '\\{';
            else {
                out += '(?:' + glob.slice(i + 1, close).split(',').map(escapeRegExp).join('|') + ')';
                i = close;
            }
        }
        else {
            out += escapeRegExp(char);
        }
    }
    return new RegExp('^' + out + '$');
}
function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
export async function listFiles(workspace, glob) {
    const matcher = globToRegExp(glob);
    const out = [];
    const walk = async (dir) => {
        const entries = await readdir(dir, { withFileTypes: true });
        for (const entry of entries) {
            if (entry.isDirectory()) {
                if (SKIP_DIRS.has(entry.name))
                    continue;
                await walk(join(dir, entry.name));
                continue;
            }
            if (!entry.isFile())
                continue;
            const rel = toWorkspacePath(workspace, join(dir, entry.name));
            if (!matcher.test(rel))
                continue;
            out.push(rel);
            if (out.length > FILES_GLOB_CAP) {
                throw new WorldCapError(`glob 匹配超过 ${FILES_GLOB_CAP} 个文件；请收窄 pattern`, FILES_GLOB_CAP);
            }
        }
    };
    await walk(workspace);
    return out.sort();
}
export async function readWorkspaceFile(workspace, path) {
    const absolute = resolveInside(workspace, path);
    const info = await stat(absolute);
    if (!info.isFile())
        throw new Error(`不是文件：${path}`);
    if (info.size > FILES_READ_CAP) {
        throw new WorldCapError(`文件超过 ${FILES_READ_CAP} 字节上限：${path}`, FILES_READ_CAP);
    }
    return await readFile(absolute, 'utf8');
}
export async function grepWorkspace(workspace, pattern, glob) {
    let regex;
    try {
        regex = new RegExp(pattern);
    }
    catch (error) {
        throw new Error(`grep pattern 不是合法正则：${error.message}`);
    }
    const files = await listFiles(workspace, glob ?? '**/*');
    const matches = [];
    let bytes = 0;
    for (const file of files) {
        let text;
        try {
            const info = await stat(join(workspace, file));
            if (info.size > FILES_READ_CAP)
                continue;
            text = await readFile(join(workspace, file), 'utf8');
        }
        catch {
            continue;
        }
        if (text.includes('\u0000'))
            continue;
        const lines = text.split('\n');
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            if (!regex.test(line))
                continue;
            matches.push({ path: file, line: i + 1, text: line });
            bytes += Buffer.byteLength(line, 'utf8');
            if (matches.length > GREP_MATCH_CAP) {
                throw new WorldCapError(`grep 匹配超过 ${GREP_MATCH_CAP} 行；请收窄 pattern 或 glob`, GREP_MATCH_CAP);
            }
            if (bytes > GREP_BYTES_CAP) {
                throw new WorldCapError(`grep 结果超过 ${GREP_BYTES_CAP} 字节；请收窄 pattern 或 glob`, GREP_BYTES_CAP);
            }
        }
    }
    return matches;
}
/** Fixed argv, never a shell (PRD FR-228). */
export function execFile(command, args, options) {
    const timeoutMs = options.timeoutMs ?? 300_000;
    const mode = options.output ?? 'full';
    const cap = mode === 'full' ? WORLD_OUTPUT_CAP : mode === 'discard' ? 0 : Math.min(mode.tail, WORLD_OUTPUT_CAP);
    return new Promise((resolvePromise, reject) => {
        let child;
        try {
            child = spawn(command, args, { cwd: options.cwd, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
        }
        catch (error) {
            reject(new Error(`无法启动 ${command}：${error.message}`));
            return;
        }
        let stdout = '';
        let stderr = '';
        let stdoutBytes = 0;
        let stderrBytes = 0;
        let settled = false;
        let killedByAbort = false;
        const finish = (fn) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            fn();
        };
        const timer = setTimeout(() => {
            finish(() => {
                child.kill('SIGKILL');
                reject(new Error(`${command} 超时（${timeoutMs}ms）；这是「世界未能作答」，可用 opts.timeoutMs 放宽`));
            });
        }, timeoutMs);
        const onAbort = () => {
            killedByAbort = true;
            child.kill('SIGKILL');
        };
        options.signal?.addEventListener('abort', onAbort, { once: true });
        child.stdout?.on('data', (chunk) => {
            stdoutBytes += chunk.length;
            if (mode === 'full' && stdoutBytes > cap) {
                child.kill('SIGKILL');
                finish(() => reject(new WorldCapError(`${command} 的 stdout 超过 16 MiB；改用 opts.output "discard" 或 { tail }`, WORLD_OUTPUT_CAP)));
                return;
            }
            if (mode === 'discard')
                return;
            stdout += chunk.toString('utf8');
            if (mode !== 'full')
                stdout = tailBytes(stdout, cap);
        });
        child.stderr?.on('data', (chunk) => {
            stderrBytes += chunk.length;
            if (mode === 'full' && stderrBytes > cap) {
                child.kill('SIGKILL');
                finish(() => reject(new WorldCapError(`${command} 的 stderr 超过 16 MiB；改用 opts.output "discard" 或 { tail }`, WORLD_OUTPUT_CAP)));
                return;
            }
            if (mode === 'discard')
                return;
            stderr += chunk.toString('utf8');
            if (mode !== 'full')
                stderr = tailBytes(stderr, cap);
        });
        child.on('error', (error) => {
            finish(() => reject(new Error(`无法启动 ${command}：${error.message}`)));
        });
        child.on('close', (code, signal) => {
            options.signal?.removeEventListener('abort', onAbort);
            if (killedByAbort) {
                finish(() => reject(new Error(`${command} 被取消`)));
                return;
            }
            finish(() => resolvePromise({ exitCode: code ?? (signal === null ? 0 : 1), stdout, stderr }));
        });
        if (options.stdin !== undefined)
            child.stdin?.end(options.stdin);
        else
            child.stdin?.end();
    });
}
function tailBytes(text, bytes) {
    const buffer = Buffer.from(text, 'utf8');
    if (buffer.length <= bytes)
        return text;
    return buffer.subarray(buffer.length - bytes).toString('utf8');
}
export function gitChangedFiles(workspace, base) {
    const args = base === undefined ? ['status', '--porcelain=v1', '-z'] : ['diff', '--name-only', base, '--'];
    return execFile('git', args, { cwd: workspace }).then((result) => {
        if (result.exitCode !== 0)
            throw new Error(`git 失败：${result.stderr.trim() || result.stdout.trim()}`);
        if (base !== undefined)
            return result.stdout.split('\n').map((l) => l.trim()).filter((l) => l !== '');
        // Porcelain v1 -z: "XY path" entries separated by NUL; renames carry two paths.
        const entries = result.stdout.split('\u0000').filter((e) => e.length > 3);
        const paths = [];
        for (let i = 0; i < entries.length; i++) {
            const entry = entries[i];
            const status = entry.slice(0, 2);
            paths.push(entry.slice(3));
            if (status.includes('R') || status.includes('C'))
                i++;
        }
        return [...new Set(paths)].sort();
    });
}
export function gitDiff(workspace, base, path) {
    const args = ['diff', base ?? 'HEAD'];
    if (path !== undefined)
        args.push('--', path);
    return execFile('git', args, { cwd: workspace }).then((result) => {
        if (result.exitCode !== 0)
            throw new Error(`git 失败：${result.stderr.trim()}`);
        if (Buffer.byteLength(result.stdout, 'utf8') > GIT_DIFF_CAP) {
            throw new WorldCapError(`diff 超过 ${GIT_DIFF_CAP} 字节；用 path 收窄`, GIT_DIFF_CAP);
        }
        return result.stdout;
    });
}
export function gitStatus(workspace) {
    return execFile('git', ['status', '--porcelain=v1', '-z', '--branch'], { cwd: workspace }).then((result) => {
        if (result.exitCode !== 0)
            throw new Error(`git 失败：${result.stderr.trim()}`);
        const parts = result.stdout.split('\u0000');
        let branch;
        const staged = [];
        const unstaged = [];
        const untracked = [];
        for (const part of parts) {
            if (part.startsWith('## ')) {
                const name = part.slice(3).split('...')[0].trim();
                if (name !== '' && name !== 'HEAD (no branch)')
                    branch = name;
                continue;
            }
            if (part.length < 4)
                continue;
            const index = part[0];
            const worktree = part[1];
            const path = part.slice(3);
            if (index === '?')
                untracked.push(path);
            else {
                if (index !== ' ')
                    staged.push(path);
                if (worktree !== ' ')
                    unstaged.push(path);
            }
        }
        const clean = staged.length === 0 && unstaged.length === 0 && untracked.length === 0;
        const status = { clean, staged, unstaged, untracked };
        if (branch !== undefined)
            status.branch = branch;
        return status;
    });
}
export function gitLog(workspace, count) {
    const n = Math.min(Math.max(Math.trunc(count ?? 20), 1), 100);
    return execFile('git', ['log', `-${n}`, '--pretty=format:%H%x1f%s%x1f%an%x1f%aI%x1e'], { cwd: workspace }).then((result) => {
        if (result.exitCode !== 0)
            throw new Error(`git 失败：${result.stderr.trim()}`);
        return result.stdout
            .split('\u001e')
            .map((chunk) => chunk.trim())
            .filter((chunk) => chunk !== '')
            .map((chunk) => {
            const [hash, subject, author, date] = chunk.split('\u001f');
            return { hash, subject, author, date };
        });
    });
}
