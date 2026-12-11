// Keep the CLI in this detached process so shutdown can invoke its own signal handlers on Windows.
const net = require('node:net');
const { socketName } = require('./dev-process.cjs');

const [, , token, cli, ...args] = process.argv;
const server = net.createServer(socket => {
  // A startup probe may time out while the CLI loads on a cold filesystem.
  socket.on('error', () => socket.destroy());
  socket.setTimeout(2000, () => socket.destroy());
  socket.once('data', data => {
    const action = data.toString().trim();
    if (action === 'status') socket.end(`${process.pid}\n`);
    else if (action === 'stop' && process.listenerCount('SIGINT')) {
      socket.end(`${process.pid}\n`, () => {
        server.close();
        process.emit('SIGINT');
      });
    } else socket.end('unavailable\n');
  });
});
server.on('error', error => {
  console.error(`FieldTrack control pipe: ${error.message}`);
  process.exitCode = 1;
});
server.listen(socketName(token), () => {
  server.unref();
  process.argv = [process.execPath, cli, ...args];
  require(cli);
});
