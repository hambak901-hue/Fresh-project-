/**
 * @file src/lib/webllm/webllm.worker.ts
 * Dedicated Web Worker host for @mlc-ai/web-llm.
 * Keeps WebGPU shader compilation, weight downloading, and token generation off the UI thread.
 */

import { WebWorkerMLCEngineHandler } from '@mlc-ai/web-llm';

const handler = new WebWorkerMLCEngineHandler();

self.onmessage = (msg: MessageEvent) => {
  handler.onmessage(msg);
};
