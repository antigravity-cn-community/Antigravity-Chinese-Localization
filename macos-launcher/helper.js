'use strict';

const fs = require('fs');
const path = require('path');
const { spawn: defaultSpawn } = require('child_process');

function loadMacLaunchModule() {
  const candidates = [
    path.join(__dirname, 'src', 'macos-launch.js'),
    path.join(__dirname, '..', 'src', 'macos-launch.js'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return require(candidate);
    }
  }
  throw new Error('Cannot locate src/macos-launch.js for macOS launcher helper.');
}

function runLauncherHelper({
  appPath,
  args = [],
  spawn = defaultSpawn,
  resolveMacApp,
  verifyOfficialApp,
  connectPipe,
  monitorWindows,
  stdout = process.stdout,
  stderr = process.stderr,
  waitTimeoutMs = 60000,
  disconnectGraceMs = 300,
  debug = process.env.ANTIGRAVITY_LAUNCH_DEBUG === '1',
  onDebug,
  processObj = process,
} = {}) {
  const macLaunch = (!resolveMacApp || !verifyOfficialApp || !connectPipe || !monitorWindows)
    ? loadMacLaunchModule()
    : null;
  const resolveApp = resolveMacApp || macLaunch.resolveMacApp;
  const verifyApp = verifyOfficialApp || macLaunch.verifyOfficialApp;
  const pipeConnector = connectPipe || macLaunch.connectPipe;
  const windowMonitor = monitorWindows || macLaunch.monitorWindows;

  const writeStatus = line => {
    try {
      stdout.write(String(line) + '\n');
    } catch (_) {}
  };
  const emitDebug = debug
    ? entry => {
        try {
          const message = '[macos-launcher-helper] ' + JSON.stringify(entry);
          if (typeof onDebug === 'function') onDebug(message);
          else stderr.write(message + '\n');
        } catch (_) {}
      }
    : () => {};

  const resolvedApp = resolveApp(appPath);
  try {
    verifyApp(resolvedApp);
  } catch (_) {
    writeStatus('failed verify');
    emitDebug({ step: 'verify-failed' });
    return Promise.resolve({ status: 'failed verify', exitCode: 1, childPid: 0 });
  }

  let child;
  try {
    child = spawn(path.join(resolvedApp, 'Contents/MacOS/Antigravity'), ['--remote-debugging-pipe', ...args], {
      stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
      cwd: '/',
    });
  } catch (_) {
    writeStatus('failed spawn');
    emitDebug({ step: 'spawn-threw' });
    return Promise.resolve({ status: 'failed spawn', exitCode: 1, childPid: 0 });
  }

  if (!child || !child.stdio || !child.stdio[3] || !child.stdio[4]) {
    writeStatus('failed spawn');
    emitDebug({ step: 'spawn-missing-pipe' });
    return Promise.resolve({ status: 'failed spawn', exitCode: 1, childPid: child?.pid || 0 });
  }

  return new Promise(resolve => {
    const { send, events, close } = pipeConnector(child.stdio[3], child.stdio[4]);
    let ready = false;
    let exited = false;
    let disconnected = false;
    let settled = false;
    let waitTimer = null;
    let graceTimer = null;

    const onSignal = () => {
      emitDebug({ step: 'signal-detach', ready });
      finish({ status: 'detached', exitCode: 0, childPid: child.pid || 0 });
    };

    const cleanup = () => {
      if (waitTimer) {
        clearTimeout(waitTimer);
        waitTimer = null;
      }
      if (graceTimer) {
        clearTimeout(graceTimer);
        graceTimer = null;
      }
      if (typeof processObj?.off === 'function') {
        processObj.off('SIGTERM', onSignal);
        processObj.off('SIGINT', onSignal);
      }
      close();
      events.removeAllListeners();
      child.stdio[3]?.destroy();
      child.stdio[4]?.destroy();
      if (typeof child.unref === 'function') child.unref();
    };

    const finish = outcome => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(outcome);
    };

    const scheduleDisconnect = step => {
      if (exited || disconnected || settled || graceTimer) return;
      graceTimer = setTimeout(() => {
        graceTimer = null;
        if (exited || disconnected || settled) return;
        disconnected = true;
        emitDebug({ step, ready });
        cleanup();
        writeStatus('disconnected');
        finish({ status: 'disconnected', exitCode: ready ? 0 : 1, childPid: child.pid || 0 });
      }, disconnectGraceMs);
    };

    if (typeof processObj?.on === 'function') {
      processObj.on('SIGTERM', onSignal);
      processObj.on('SIGINT', onSignal);
    }

    child.once('error', () => {
      exited = true;
      emitDebug({ step: 'child-error' });
      cleanup();
      writeStatus('failed spawn');
      finish({ status: 'failed spawn', exitCode: 1, childPid: child.pid || 0 });
    });

    child.once('exit', code => {
      exited = true;
      const normalizedCode = typeof code === 'number' ? code : 1;
      emitDebug({ step: 'child-exit', code: normalizedCode, ready });
      cleanup();
      writeStatus('exited ' + normalizedCode);
      finish({
        status: 'exited',
        exitCode: ready && normalizedCode === 0 ? 0 : normalizedCode,
        childPid: child.pid || 0,
      });
    });

    if (child.pid) {
      writeStatus('pid ' + child.pid);
    }

    waitTimer = setTimeout(() => {
      waitTimer = null;
      if (!ready && !exited && !disconnected && !settled) {
        emitDebug({ step: 'waiting' });
        writeStatus('waiting');
      }
    }, waitTimeoutMs);

    events.once('disconnect', () => {
      scheduleDisconnect('disconnected');
    });

    windowMonitor(send, events, () => {
      if (ready || exited || disconnected || settled) return;
      ready = true;
      if (waitTimer) {
        clearTimeout(waitTimer);
        waitTimer = null;
      }
      emitDebug({ step: 'ready' });
      writeStatus('ready');
    }, () => {
      if (exited || disconnected || settled) return;
      emitDebug({ step: 'monitor-error', ready });
    }, emitDebug);

    send('Target.setDiscoverTargets', { discover: true }, undefined, waitTimeoutMs).catch(() => {
      if (!exited && !disconnected && !settled) {
        scheduleDisconnect('discover-error');
      }
    });
  });
}

if (require.main === module) {
  runLauncherHelper({ appPath: process.argv[2] }).then(result => {
    process.exitCode = result.exitCode;
  }).catch(() => {
    try { process.stdout.write('failed spawn\n'); } catch (_) {}
    process.exitCode = 1;
  });
}

module.exports = {
  loadMacLaunchModule,
  runLauncherHelper,
};
