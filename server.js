import { createAppServer } from './src/web/server.js';

const port = Number(process.env.PORT ?? process.env.SERVER_PORT ?? 8081);
const host = process.env.HOST ?? '0.0.0.0';

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new RangeError('PORT must be an integer between 1 and 65535');
}

const server = createAppServer();
server.on('error', (error) => {
  console.error(`Could not start YATV: ${error.message}`);
  process.exitCode = 1;
});
server.listen(port, host, () => {
  console.log(`YATV is running at http://localhost:${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    server.close();
    server.closeIdleConnections();
  });
}
