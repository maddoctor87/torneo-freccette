/**
 * Performance Test Suite for Torneo Freccette
 * Tests critical paths and performance metrics
 */

import { Server } from 'socket.io';
import { createServer } from 'http';
import { io as ioClient } from 'socket.io-client';
import process from 'process';

const TEST_CONFIG = {
  PORT: 3001,
  NUM_CLIENTS: 10,
  MESSAGES_PER_CLIENT: 100,
  TEST_DURATION: 60000, // 60 seconds
};

// Performance metrics collection
class PerformanceMetrics {
  constructor(name) {
    this.name = name;
    this.durations = [];
    this.startTime = null;
    this.memoryStart = null;
  }

  start() {
    this.startTime = Date.now();
    this.memoryStart = process.memoryUsage().heapUsed;
  }

  end() {
    const duration = Date.now() - this.startTime;
    this.durations.push(duration);
    return duration;
  }

  getMemoryDelta() {
    return process.memoryUsage().heapUsed - this.memoryStart;
  }

  getStats() {
    const sorted = [...this.durations].sort((a, b) => a - b);
    const sum = sorted.reduce((a, b) => a + b, 0);
    const avg = sum / sorted.length;
    const p50 = sorted[Math.floor(sorted.length * 0.5)];
    const p95 = sorted[Math.floor(sorted.length * 0.95)];
    const p99 = sorted[Math.floor(sorted.length * 0.99)];

    return {
      name: this.name,
      count: sorted.length,
      min: sorted[0],
      max: sorted[sorted.length - 1],
      avg: avg.toFixed(2),
      p50: p50,
      p95: p95,
      p99: p99,
      total: sum,
    };
  }
}

// Test 1: Connection Performance
async function testConnectionPerformance() {
  console.log('\n📊 TEST 1: Connection Performance');
  console.log('═'.repeat(50));

  const server = createServer();
  const io = new Server(server, {
    cors: { origin: '*' },
    transports: ['websocket'],
  });

  const metrics = new PerformanceMetrics('Connection Time');
  const clients = [];

  return new Promise((resolve) => {
    server.listen(TEST_CONFIG.PORT, async () => {
      try {
        // Create multiple clients
        for (let i = 0; i < TEST_CONFIG.NUM_CLIENTS; i++) {
          metrics.start();
          const client = ioClient(`http://localhost:${TEST_CONFIG.PORT}`, {
            transports: ['websocket'],
          });

          client.on('connect', () => {
            const duration = metrics.end();
            console.log(`Client ${i + 1} connected in ${duration}ms`);
          });

          clients.push(client);
        }

        // Wait for all connections
        await new Promise((resolve) => setTimeout(resolve, 2000));

        console.log('\n📈 Connection Stats:');
        console.table(metrics.getStats());

        // Cleanup
        clients.forEach((c) => c.disconnect());
        io.close();
        server.close();
        resolve();
      } catch (err) {
        console.error('Connection test failed:', err);
        resolve();
      }
    });
  });
}

// Test 2: Message Throughput
async function testMessageThroughput() {
  console.log('\n📊 TEST 2: Message Throughput');
  console.log('═'.repeat(50));

  const server = createServer();
  const io = new Server(server, {
    cors: { origin: '*' },
    transports: ['websocket'],
  });

  const metrics = new PerformanceMetrics('Message Roundtrip');
  let messagesReceived = 0;

  return new Promise((resolve) => {
    io.on('connection', (socket) => {
      socket.on('test_message', (data, callback) => {
        messagesReceived++;
        callback({ received: true });
      });
    });

    server.listen(TEST_CONFIG.PORT + 1, async () => {
      try {
        const client = ioClient(`http://localhost:${TEST_CONFIG.PORT + 1}`, {
          transports: ['websocket'],
        });

        client.on('connect', async () => {
          console.log('Connected, sending messages...');

          // Send messages rapidly
          for (let i = 0; i < TEST_CONFIG.MESSAGES_PER_CLIENT; i++) {
            metrics.start();
            client.emit(
              'test_message',
              { id: i, timestamp: Date.now() },
              () => {
                metrics.end();
              }
            );
          }

          // Wait for all messages
          await new Promise((resolve) => setTimeout(resolve, 3000));

          console.log(`\n📈 Message Throughput Stats:`);
          console.log(`Messages sent: ${TEST_CONFIG.MESSAGES_PER_CLIENT}`);
          console.log(`Messages received: ${messagesReceived}`);
          console.table(metrics.getStats());

          client.disconnect();
          io.close();
          server.close();
          resolve();
        });
      } catch (err) {
        console.error('Throughput test failed:', err);
        resolve();
      }
    });
  });
}

// Test 3: Memory Usage Under Load
async function testMemoryUsage() {
  console.log('\n📊 TEST 3: Memory Usage Under Load');
  console.log('═'.repeat(50));

  const server = createServer();
  const io = new Server(server, {
    cors: { origin: '*' },
    transports: ['websocket'],
  });

  const memoryReadings = [];
  let messageCount = 0;

  return new Promise((resolve) => {
    io.on('connection', (socket) => {
      socket.on('load_test', (data) => {
        messageCount++;
      });
    });

    server.listen(TEST_CONFIG.PORT + 2, async () => {
      try {
        const clients = [];

        // Create connections
        for (let i = 0; i < TEST_CONFIG.NUM_CLIENTS; i++) {
          const client = ioClient(`http://localhost:${TEST_CONFIG.PORT + 2}`, {
            transports: ['websocket'],
          });
          clients.push(client);
        }

        await new Promise((resolve) => setTimeout(resolve, 1000));

        console.log('Sending load test messages...');
        const testStart = Date.now();

        // Send messages from all clients
        const interval = setInterval(() => {
          memoryReadings.push({
            timestamp: Date.now() - testStart,
            heap: (process.memoryUsage().heapUsed / 1024 / 1024).toFixed(2),
            external: (process.memoryUsage().external / 1024 / 1024).toFixed(2),
          });

          clients.forEach((client) => {
            client.emit('load_test', {
              timestamp: Date.now(),
              data: 'x'.repeat(1024), // 1KB of data
            });
          });

          if (Date.now() - testStart > 5000) {
            clearInterval(interval);

            console.log('\n📈 Memory Usage Over Time:');
            console.table(memoryReadings);
            console.log(
              `\nTotal messages sent: ${messageCount}`
            );

            clients.forEach((c) => c.disconnect());
            io.close();
            server.close();
            resolve();
          }
        }, 500);
      } catch (err) {
        console.error('Memory test failed:', err);
        resolve();
      }
    });
  });
}

// Test 4: Event Emit Performance
async function testEventEmitPerformance() {
  console.log('\n📊 TEST 4: Event Emit Performance');
  console.log('═'.repeat(50));

  const server = createServer();
  const io = new Server(server, {
    cors: { origin: '*' },
    transports: ['websocket'],
  });

  const metrics = {
    emit: new PerformanceMetrics('Emit Time'),
    broadcast: new PerformanceMetrics('Broadcast Time'),
  };

  return new Promise((resolve) => {
    io.on('connection', (socket) => {
      socket.on('perf_emit', (data, callback) => {
        callback({ ok: true });
      });
    });

    server.listen(TEST_CONFIG.PORT + 3, async () => {
      try {
        const clients = [];

        // Create 5 clients
        for (let i = 0; i < 5; i++) {
          const client = ioClient(`http://localhost:${TEST_CONFIG.PORT + 3}`, {
            transports: ['websocket'],
          });
          clients.push(client);
        }

        await new Promise((resolve) => setTimeout(resolve, 1000));

        // Test emit performance
        console.log('Testing emit performance...');
        for (let i = 0; i < 50; i++) {
          metrics.emit.start();
          clients[0].emit('perf_emit', { test: i }, () => {
            metrics.emit.end();
          });
        }

        await new Promise((resolve) => setTimeout(resolve, 2000));

        console.log('\n📈 Emit Performance Stats:');
        console.table(metrics.emit.getStats());

        clients.forEach((c) => c.disconnect());
        io.close();
        server.close();
        resolve();
      } catch (err) {
        console.error('Emit test failed:', err);
        resolve();
      }
    });
  });
}

// Main test runner
async function runAllTests() {
  console.log('\n');
  console.log('╔════════════════════════════════════════════════════╗');
  console.log('║   TORNEO FRECCETTE - PERFORMANCE TEST SUITE        ║');
  console.log('╚════════════════════════════════════════════════════╝');

  const startTime = Date.now();

  try {
    await testConnectionPerformance();
    await testMessageThroughput();
    await testMemoryUsage();
    await testEventEmitPerformance();

    const totalTime = Date.now() - startTime;

    console.log('\n');
    console.log('╔════════════════════════════════════════════════════╗');
    console.log('║            ✅ ALL TESTS COMPLETED                  ║');
    console.log(`║            Total time: ${totalTime}ms                   ║`);
    console.log('╚════════════════════════════════════════════════════╝');
  } catch (err) {
    console.error('Test suite failed:', err);
    process.exit(1);
  }

  process.exit(0);
}

// Run tests
runAllTests();
