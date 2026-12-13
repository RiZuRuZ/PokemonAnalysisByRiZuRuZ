import { createServer } from '../src/server';

const port = Number(process.env.PORT) || 5173;
const server = createServer();
server.listen(port, '127.0.0.1', () => {
  console.log(`Champions Team Tuner is running at http://localhost:${port}`);
  console.log('Press Ctrl+C to stop.');
});
const stop = () => server.close(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
