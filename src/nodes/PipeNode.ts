import { ExecuteNode } from '@gravitydock/types';
import type { GravityDockAPI } from '@gravitydock/types';
import { formatDisplayCommand, tokenizeCommand } from '../utils/commandParser';
import type { ShellEnvValue } from './ShellEnvNode';

declare const gravityDock: GravityDockAPI;

export class PipeNode extends ExecuteNode {
    readonly category = { name: 'Shell', accent: 'emerald-500' } as any;
    readonly typeId = 'shell-pipe';
    readonly displayName = 'Pipe';
    readonly description = 'Pipes stdout from one shell command into stdin of a second command and returns combined execution results and terminal output.';
    readonly visible = true;
    readonly previewable = true;
    readonly inputs = [
        { name: 'Command 1', acceptsType: 'core:string' },
        { name: 'Command 2', acceptsType: 'core:string' },
        { name: 'Env', acceptsType: 'shell:env' },
        { name: 'Stdin', acceptsType: 'core:string' },
    ];
    readonly outputs = [
        { name: 'stdout', outputType: 'core:string' },
        { name: 'stderr', outputType: 'core:string' },
        { name: 'exitCode', outputType: 'core:number' },
        { name: 'success', outputType: 'core:boolean' },
        { name: 'durationMs', outputType: 'core:number' },
        { name: 'Terminal', outputType: 'core:terminal' },
    ];
    readonly properties = [
        {
            name: 'command1',
            label: 'Command 1',
            type: 'text' as const,
            defaultValue: '',
        },
        {
            name: 'command2',
            label: 'Command 2',
            type: 'text' as const,
            defaultValue: '',
        },
        {
            name: 'cwd',
            label: 'Working Directory',
            type: 'filepath' as const,
            defaultValue: '',
            dialogProperties: ['openDirectory'],
        },
    ];

    async evaluate(inputs: Record<string, any>, properties: Record<string, any>): Promise<Record<string, any>> {
        const cmd1 = String(inputs['Command 1'] ?? properties.command1 ?? '').trim();
        const cmd2 = String(inputs['Command 2'] ?? properties.command2 ?? '').trim();
        if (!cmd1 || !cmd2) {
            return {
                stdout: '',
                stderr: 'Both Command 1 and Command 2 are required.',
                exitCode: 1,
                success: false,
                durationMs: 0,
                Terminal: { type: 'core:terminal', chunks: [], command: '', running: false, exitCode: 1, durationMs: 0 },
            };
        }

        if (!gravityDock.shell?.run) {
            throw new Error('Shell runner is not available in this environment.');
        }

        const nodeId = typeof properties._nodeId === 'string' ? properties._nodeId : undefined;
        const envObj: ShellEnvValue | undefined = inputs.Env && inputs.Env.__shellEnv ? inputs.Env : undefined;
        const cwd = (typeof properties.cwd === 'string' && properties.cwd.trim())
            ? properties.cwd.trim()
            : envObj?.cwd;

        const runStep = async (cmd: string, stdinText?: string) => {
            const tokens = tokenizeCommand(cmd);
            let program = tokens[0] || '';
            const args = tokens.slice(1);
            if (envObj?.pythonPath && (program === 'python' || program === 'python3')) {
                program = envObj.pythonPath;
            }
            return {
                display: formatDisplayCommand([program, ...args]),
                result: await gravityDock.shell!.run({
                    program,
                    args,
                    cwd,
                    env: envObj?.env,
                    stdin: stdinText,
                    shell: false,
                    nodeId,
                    displayCommand: `${cmd1} | ${cmd2}`,
                }),
            };
        };

        const chunks: Array<{ stream: 'stdout' | 'stderr'; text: string }> = [];
        const offChunk = gravityDock.shell.onChunk((ev) => {
            if (!nodeId || ev.nodeId === nodeId) {
                chunks.push({ stream: ev.stream, text: ev.text });
            }
        });

        try {
            const step1 = await runStep(cmd1, typeof inputs.Stdin === 'string' ? inputs.Stdin : undefined);
            if (!step1.result.success) {
                return {
                    stdout: step1.result.stdout,
                    stderr: step1.result.stderr,
                    exitCode: step1.result.exitCode ?? 1,
                    success: false,
                    durationMs: step1.result.durationMs,
                    Terminal: {
                        type: 'core:terminal',
                        chunks,
                        command: `${cmd1} | ${cmd2}`,
                        cwd,
                        running: false,
                        exitCode: step1.result.exitCode,
                        durationMs: step1.result.durationMs,
                    },
                };
            }

            const step2 = await runStep(cmd2, step1.result.rawStdout);
            const totalDuration = step1.result.durationMs + step2.result.durationMs;
            const combinedStderr = [step1.result.stderr, step2.result.stderr].filter(Boolean).join('\n');

            return {
                stdout: step2.result.stdout,
                stderr: combinedStderr,
                exitCode: step2.result.exitCode ?? 0,
                success: step2.result.success,
                durationMs: totalDuration,
                Terminal: {
                    type: 'core:terminal',
                    chunks,
                    command: `${cmd1} | ${cmd2}`,
                    cwd,
                    running: false,
                    exitCode: step2.result.exitCode,
                    durationMs: totalDuration,
                },
            };
        } finally {
            if (offChunk) offChunk();
        }
    }
}
