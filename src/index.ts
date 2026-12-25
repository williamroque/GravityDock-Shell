import type { GravityDockAPI } from '@gravitydock/types';
import { RunNode } from './nodes/RunNode';
import { ShellEnvNode } from './nodes/ShellEnvNode';
import { PipeNode } from './nodes/PipeNode';

declare const gravityDock: GravityDockAPI;

const nodes = [
    new RunNode(),
    new ShellEnvNode(),
    new PipeNode(),
];

const serializableNodes = nodes.map((n) => ({
    typeId: n.typeId,
    displayName: n.displayName,
    description: n.description,
    category: n.category,
    nodeInterface: n.nodeInterface,
    visible: n.visible,
    previewable: (n as any).previewable,
    inputs: n.inputs,
    outputs: n.outputs,
    properties: n.properties,
    dynamicInputs: n.dynamicInputs,
    dynamicOutputs: n.dynamicOutputs,
}));

gravityDock.registerNodes(serializableNodes);

gravityDock.onEvaluateNode(async ({ typeId, inputs, properties }: any) => {
    const node = nodes.find((n) => n.typeId === typeId);
    if (!node) {
        throw new Error(`Unknown node type: ${typeId}`);
    }
    return await node.evaluate(inputs, properties);
});
