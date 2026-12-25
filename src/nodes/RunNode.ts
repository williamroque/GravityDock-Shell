import { ExecuteNode } from '@gravitydock/types';
import type { GravityDockAPI } from '@gravitydock/types';
import {
    extractCommandPlaceholders,
    formatDisplayCommand,
    hasShellOperators,
    isDataframeValue,
    resolveCommandTokens,
    resolveShellCommandString,
    serializeDataframeToCsv,
} from '../utils/commandParser';
import type { ShellEnvValue } from './ShellEnvNode';

declare const gravityDock: GravityDockAPI;

const lastTempDirByNode = new Map<string, string>();

export class RunNode extends ExecuteNode {
    readonly category = { name: 'Shell', accent: 'emerald-500' } as any;
    readonly typeId = 'shell-run';
    readonly displayName = 'Run';
    readonly description = 'Executes a shell or direct command with optional placeholder inputs, outputs, stdin, and environment settings.';
    readonly visible = true;
    readonly previewable = true;
    readonly inputs = [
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
            name: 'command',
            label: 'Command',
            type: 'text' as const,
            defaultValue: 'echo \'Hello World!\'',
            isPrimary: true,
        },
        {
            name: 'cwd',
            label: 'Working Directory',
            type: 'filepath' as const,
            defaultValue: '',
            dialogProperties: ['openDirectory'],
        },
        {
            name: 'shell',
            label: 'Shell',
            type: 'select' as const,
            defaultValue: 'auto',
            options: [
                { label: 'Auto (Direct / System)', value: 'auto' },
                { label: 'Direct (No Shell)', value: 'none' },
                { label: 'zsh', value: '/bin/zsh' },
                { label: 'bash', value: '/bin/bash' },
                { label: 'sh', value: '/bin/sh' },
                { label: 'Custom Path', value: 'custom' },
            ],
        },
        {
            name: 'shellPath',
            label: 'Shell Path Override',
            type: 'filepath' as const,
            defaultValue: '',
        },
    ];

    async evaluate(inputs: Record<string, any>, properties: Record<string, any>): Promise<Record<string, any>> {
        const template = String(properties.command || '').trim();
        if (!template) {
            return {
                stdout: '',
                stderr: '',
                exitCode: 0,
                success: true,
                durationMs: 0,
                Terminal: { type: 'core:terminal', chunks: [], command: '', running: false, exitCode: 0, durationMs: 0 },
            };
        }

        const nodeId = typeof properties._nodeId === 'string' ? properties._nodeId : undefined;
        const envObj: ShellEnvValue | undefined = inputs.Env && inputs.Env.__shellEnv ? inputs.Env : undefined;
        const cwd = (typeof properties.cwd === 'string' && properties.cwd.trim())
            ? properties.cwd.trim()
            : envObj?.cwd;

        const { inputs: placeholderInputs, outputs: placeholderOutputs } = extractCommandPlaceholders(template);

        let runTempDir: string | undefined;
        if ((placeholderOutputs.length > 0 || placeholderInputs.some((k) => isDataframeValue(inputs[k]))) && gravityDock.fs?.getTempDir) {
            const prevDir = nodeId ? lastTempDirByNode.get(nodeId) : undefined;
            runTempDir = await gravityDock.fs.getTempDir('shell', prevDir);
            if (nodeId) {
                lastTempDirByNode.set(nodeId, runTempDir);
            }
        }

        const inputValues: Record<string, string> = {};
        const tempInputFiles: string[] = [];

        for (const name of placeholderInputs) {
            const val = inputs[name];
            if (val === undefined || val === null) {
                inputValues[name] = '';
            } else if (isDataframeValue(val) && runTempDir) {
                const csvPath = `${runTempDir}/${name}.csv`;
                const csv = serializeDataframeToCsv(val);
                await gravityDock.fs.writeFile(csvPath, csv);
                tempInputFiles.push(csvPath);
                inputValues[name] = csvPath;
            } else if (Array.isArray(val)) {
                inputValues[name] = val.map((v) => String(v)).join(' ');
            } else {
                inputValues[name] = String(val);
            }
        }

        const outputPaths: Record<string, string> = {};
        if (runTempDir) {
            for (const outName of placeholderOutputs) {
                outputPaths[outName] = `${runTempDir}/${outName}`;
            }
        }

        const tokens = resolveCommandTokens(template, inputValues, outputPaths);
        let program = tokens[0] || '';
        const args = tokens.slice(1);

        if (envObj?.pythonPath && (program === 'python' || program === 'python3')) {
            program = envObj.pythonPath;
        }

        const shellSetting = String(properties.shell || 'auto');
        const customShellPath = typeof properties.shellPath === 'string' ? properties.shellPath.trim() : '';
        const useShell: boolean | string = customShellPath
            ? customShellPath
            : shellSetting === 'none' || shellSetting === 'custom'
                ? false
                : shellSetting === 'auto'
                    ? hasShellOperators(template)
                    : shellSetting;

        let spawnProgram = program;
        let spawnArgs = args;
        let displayCommand = formatDisplayCommand([program, ...args]);

        if (useShell) {
            let shellCmd = resolveShellCommandString(template, inputValues, outputPaths);
            if (envObj?.pythonPath) {
                shellCmd = shellCmd.replace(/^python3?\b/, shellQuoteArg(envObj.pythonPath));
            }
            spawnProgram = shellCmd;
            spawnArgs = [];
            displayCommand = shellCmd;
        }

        const chunks: Array<{ stream: 'stdout' | 'stderr'; text: string }> = [];
        const offChunk = gravityDock.shell?.onChunk((ev) => {
            if (!nodeId || ev.nodeId === nodeId) {
                chunks.push({ stream: ev.stream, text: ev.text });
            }
        });

        try {
            if (!gravityDock.shell?.run) {
                throw new Error('Shell runner is not available in this environment.');
            }

            const res = await gravityDock.shell.run({
                program: spawnProgram,
                args: spawnArgs,
                cwd,
                env: envObj?.env,
                stdin: typeof inputs.Stdin === 'string' ? inputs.Stdin : undefined,
                shell: useShell,
                nodeId,
                displayCommand,
            });

            const terminal = {
                type: 'core:terminal',
                chunks,
                command: displayCommand,
                cwd,
                running: false,
                exitCode: res.exitCode,
                durationMs: res.durationMs,
            };

            const out: Record<string, any> = {
                stdout: res.stdout,
                stderr: res.stderr,
                exitCode: res.exitCode ?? -1,
                success: res.success,
                durationMs: res.durationMs,
                Terminal: terminal,
            };

            for (const outName of placeholderOutputs) {
                if (outputPaths[outName]) {
                    out[outName] = outputPaths[outName];
                }
            }

            return out;
        } finally {
            if (offChunk) offChunk();
        }
    }
}
