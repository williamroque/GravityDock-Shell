export interface ParsedPlaceholders {
    inputs: string[];
    outputs: string[];
}

export function extractCommandPlaceholders(template: string): ParsedPlaceholders {
    const inputs: string[] = [];
    const outputs: string[] = [];
    const seenIn = new Set<string>();
    const seenOut = new Set<string>();

    const regex = /\{(>)?([a-zA-Z0-9_.-]+)\}/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(template)) !== null) {
        const isOutput = Boolean(match[1]);
        const name = match[2];
        if (isOutput) {
            if (!seenOut.has(name)) {
                seenOut.add(name);
                outputs.push(name);
            }
        } else if (!seenIn.has(name)) {
            seenIn.add(name);
            inputs.push(name);
        }
    }

    return { inputs, outputs };
}

export function tokenizeCommand(command: string): string[] {
    const tokens: string[] = [];
    let current = '';
    let quote: '\'' | '"' | null = null;
    let escaped = false;

    for (let i = 0; i < command.length; i++) {
        const ch = command[i];

        if (escaped) {
            current += ch;
            escaped = false;
            continue;
        }

        if (ch === '\\' && quote !== '\'') {
            escaped = true;
            continue;
        }

        if (quote) {
            if (ch === quote) {
                quote = null;
            } else {
                current += ch;
            }
            continue;
        }

        if (ch === '\'' || ch === '"') {
            quote = ch;
            continue;
        }

        if (/\s/.test(ch)) {
            if (current.length > 0) {
                tokens.push(current);
                current = '';
            }
            continue;
        }

        current += ch;
    }

    if (current.length > 0) {
        tokens.push(current);
    }

    return tokens;
}

export function resolveCommandTokens(
    template: string,
    inputValues: Record<string, string>,
    outputPaths: Record<string, string>
): string[] {
    const rawTokens = tokenizeCommand(template);
    return rawTokens.map((token) =>
        token.replace(/\{(>)?([a-zA-Z0-9_.-]+)\}/g, (full, isOut, name) => {
            if (isOut) {
                return outputPaths[name] !== undefined ? outputPaths[name] : full;
            }
            return inputValues[name] !== undefined ? inputValues[name] : full;
        })
    );
}

export function hasShellOperators(command: string): boolean {
    let quote: '\'' | '"' | null = null;
    let escaped = false;
    for (let i = 0; i < command.length; i++) {
        const ch = command[i];
        if (escaped) {
            escaped = false;
            continue;
        }
        if (ch === '\\' && quote !== '\'') {
            escaped = true;
            continue;
        }
        if (quote) {
            if (ch === quote) quote = null;
            continue;
        }
        if (ch === '\'' || ch === '"') {
            quote = ch;
            continue;
        }
        if (ch === '>' || ch === '<' || ch === '|' || ch === ';' || ch === '&' || ch === '$' || ch === '`') {
            return true;
        }
    }
    return false;
}

export function shellQuoteArg(val: string): string {
    if (val === '') return '\'\'';
    if (/^[a-zA-Z0-9_./:=+-]+$/.test(val)) return val;
    return `'${val.replace(/'/g, '\'\\\'\'')}'`;
}

export function resolveShellCommandString(
    template: string,
    inputValues: Record<string, string>,
    outputPaths: Record<string, string>
): string {
    return template.replace(/\{(>)?([a-zA-Z0-9_.-]+)\}/g, (full, isOut, name) => {
        if (isOut) {
            return outputPaths[name] !== undefined ? shellQuoteArg(outputPaths[name]) : full;
        }
        return inputValues[name] !== undefined ? shellQuoteArg(inputValues[name]) : full;
    });
}

export function formatDisplayCommand(tokens: string[]): string {
    return tokens
        .map((t) => (/[\s"'\\]/.test(t) ? `'${t.replace(/'/g, '\'\\\'\'')}'` : t))
        .join(' ');
}

export function parseEnvText(text: string): Record<string, string> {
    const env: Record<string, string> = {};
    if (!text) return env;
    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const eqIdx = line.indexOf('=');
        if (eqIdx <= 0) continue;
        const key = line.slice(0, eqIdx).trim();
        let val = line.slice(eqIdx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith('\'') && val.endsWith('\''))) {
            val = val.slice(1, -1);
        }
        if (key) env[key] = val;
    }
    return env;
}

function escapeCsvCell(val: unknown): string {
    if (val === null || val === undefined) return '';
    const str = typeof val === 'object' ? JSON.stringify(val) : String(val);
    if (/[",\r\n]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
}

export function isDataframeValue(val: unknown): boolean {
    if (!val || typeof val !== 'object') return false;
    const obj = val as Record<string, any>;
    if (typeof obj.toCSV === 'function') return true;
    if (obj.__arqueroData) return true;
    if (Array.isArray(obj.rows) && Array.isArray(obj.columns)) return true;
    if (typeof obj.objects === 'function') return true;
    return false;
}

export function serializeDataframeToCsv(val: any): string {
    if (!val || typeof val !== 'object') return '';
    if (typeof val.toCSV === 'function') {
        return val.toCSV();
    }

    let rows: Record<string, any>[] = [];
    let columns: string[] = [];

    if (val.__arqueroData && typeof val.__arqueroData === 'object') {
        const data = val.__arqueroData;
        columns = Object.keys(data);
        const rowCount = columns.length > 0 && Array.isArray(data[columns[0]]) ? data[columns[0]].length : 0;
        for (let r = 0; r < rowCount; r++) {
            const row: Record<string, any> = {};
            for (const col of columns) {
                row[col] = data[col][r];
            }
            rows.push(row);
        }
    } else if (Array.isArray(val.rows) && Array.isArray(val.columns)) {
        columns = val.columns.map((c: any) => (typeof c === 'string' ? c : c.name || String(c)));
        rows = val.rows;
    } else if (typeof val.objects === 'function') {
        rows = val.objects();
        if (rows.length > 0) columns = Object.keys(rows[0]);
    } else if (Array.isArray(val) && val.length > 0 && typeof val[0] === 'object') {
        rows = val;
        columns = Object.keys(val[0]);
    }

    if (columns.length === 0) return '';
    const header = columns.map(escapeCsvCell).join(',');
    const body = rows.map((row) => columns.map((col) => escapeCsvCell(row[col])).join(','));
    return [header, ...body].join('\n');
}
