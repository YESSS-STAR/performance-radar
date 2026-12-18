import type { ExtensionContext } from 'vscode';
import { activateProduct } from './product';

export function activate(context: ExtensionContext): void {
  activateProduct(context, { namespace: 'performanceRadar', title: 'Performance Radar', safeRemoval: false });
}
