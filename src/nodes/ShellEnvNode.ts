import { BaseNode } from '@gravitydock/types';
import { parseEnvText } from '../utils/commandParser';

export interface ShellEnvValue {
    __shellEnv: 1;
    pythonPath?: string;
    cwd?: string;
    env: Record<string, string>;
}

export class ShellEnvNode extends BaseNode {
    readonly category = { name: 'Shell', accent: 'amber-500' } as any;
    readonly typeId = 'shell-env';
    readonly displayName = 'Shell Env';
    readonly description = 'Builds a reusable shell environment object with working directory, Python interpreter, and merged environment variables.';
    readonly visible = true;
    readonly inputs = [
        { name: 'CWD', acceptsType: ['core:path', 'core:string'] },
        { name: 'Env', acceptsType: 'shell:env' },
    ];
    readonly outputs = [
        { name: 'Env', outputType: 'shell:env' },
    ];
    readonly properties = [
        {
            name: 'pythonPath',
            label: 'Python Interpreter',
            type: 'filepath' as const,
            defaultValue: '',
        },
        {
            name: 'cwd',
            label: 'Working Directory',
            type: 'filepath' as const,
            defaultValue: '',
            dialogProperties: ['openDirectory'],
        },
        {
            name: 'envText',
            label: 'Environment Variables (KEY=VALUE)',
            type: 'text' as const,
            defaultValue: '',
        },
    ];

    async evaluate(inputs: Record<string, any>, properties: Record<string, any>): Promise<Record<string, any>> {
        const parentEnv: ShellEnvValue | undefined = inputs.Env && inputs.Env.__shellEnv ? inputs.Env : undefined;
        const parsedEnv = parseEnvText(String(properties.envText || ''));

        const cwdInput = typeof inputs.CWD === 'string' && inputs.CWD.trim() ? inputs.CWD.trim() : '';
        const cwdProp = typeof properties.cwd === 'string' && properties.cwd.trim() ? properties.cwd.trim() : '';
        const cwd = cwdInput || cwdProp || parentEnv?.cwd || undefined;

        const pythonProp = typeof properties.pythonPath === 'string' && properties.pythonPath.trim()
            ? properties.pythonPath.trim()
            : '';
        const pythonPath = pythonProp || parentEnv?.pythonPath || undefined;

        const mergedEnv: Record<string, string> = {
            ...(parentEnv?.env || {}),
            ...parsedEnv,
        };

        if (pythonPath) {
            const sep = pythonPath.includes('\\') ? '\\' : '/';
            const binDir = pythonPath.slice(0, pythonPath.lastIndexOf(sep));
            if (binDir) {
                mergedEnv.VIRTUAL_ENV = binDir.replace(/[\\/](bin|Scripts)$/, '');
            }
        }

        const result: ShellEnvValue = {
            __shellEnv: 1,
            pythonPath,
            cwd,
            env: mergedEnv,
        };

        return { Env: result };
    }
}
