const { parentPort } = require('worker_threads');
const sharp = require('sharp');
const { convert, preview } = require('./convert');

sharp.concurrency(Number(process.env.BENCH_THREADS) || 3);

parentPort.on('message', async (job) => {
  try {
    const run = job.kind === 'preview' ? preview : convert;
    parentPort.postMessage({ id: job.id, ...(await run(job)) });
  } catch (err) {
    parentPort.postMessage({ id: job.id, ok: false, code: 'FAILED', message: String((err && err.message) || err) });
  }
});

parentPort.postMessage({ ready: true });
