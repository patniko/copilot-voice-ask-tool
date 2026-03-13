/**
 * Electron Main Process - Tray App for Voice Calls
 * 
 * Copilot Voice Ask: A minimal tray app that handles voice calls
 * from the Copilot CLI MCP tool via Eleven Labs conversational AI.
 */
const path = require('path');
const { app } = require('electron');

// Load .env from the right location (project root in dev, resources in packaged)
const envPath = app.isPackaged 
  ? path.join(process.resourcesPath, '.env')
  : path.join(__dirname, '../../.env');
require('dotenv').config({ path: envPath });

const { Tray, Menu, nativeImage, BrowserWindow, ipcMain, session, systemPreferences } = require('electron');
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { registerVoiceHandlers, closeActiveSession } = require('./elevenLabs');

// Prevent multiple instances
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
  process.exit(0);
}

// Request microphone access on macOS
async function requestMicrophoneAccess() {
  if (process.platform === 'darwin') {
    const status = systemPreferences.getMediaAccessStatus('microphone');
    console.log(`🎤 Microphone access status: ${status}`);
    
    if (status === 'not-determined') {
      console.log('🎤 Microphone permission not yet determined - will prompt on first call');
      return false;
    } else if (status === 'granted') {
      return true;
    } else {
      console.log('❌ Microphone access denied. Please enable in System Preferences > Privacy & Security > Microphone');
      return false;
    }
  }
  return true;
}

// Handle permission requests for microphone
app.on('ready', () => {
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    console.log(`🔐 Permission requested: ${permission}`);
    if (permission === 'media' || permission === 'microphone') {
      console.log('✅ Granting microphone permission');
      callback(true);
    } else {
      callback(true);
    }
  });
  
  session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
    if (permission === 'media' || permission === 'microphone') {
      return true;
    }
    return true;
  });
});

const API_PORT = 19741;

/** @type {Electron.Tray | null} */
let tray = null;

/** @type {Electron.BrowserWindow | null} */
let callWindow = null;

/** @type {Electron.BrowserWindow | null} */
let historyWindow = null;

/** @type {import('http').Server | null} */
let httpServer = null;

/** @type {Map<string, { request: any, resolve: Function, reject: Function }>} */
const pendingCalls = new Map();

/** @type {any[]} */
const callQueue = [];

/** @type {any | null} */
let activeCall = null;

// Load call history from disk
const { CallHistoryDB } = require('./callHistory');
const historyDB = new CallHistoryDB();

function getResourcesPath() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath);
  }
  return path.resolve(__dirname, '../..');
}

function getIconPath() {
  const resourcesPath = getResourcesPath();
  if (process.platform === 'darwin') {
    return path.join(resourcesPath, 'assets', 'tray-icon.png');
  }
  return path.join(resourcesPath, 'assets', 'tray-icon.ico');
}

function createTray() {
  const iconPath = getIconPath();
  let icon;

  try {
    icon = nativeImage.createFromPath(iconPath);
    if (process.platform === 'darwin') {
      icon = icon.resize({ width: 16, height: 16 });
      icon.setTemplateImage(false);
    }
  } catch (error) {
    console.error('Failed to load tray icon:', error);
    icon = nativeImage.createEmpty();
  }

  tray = new Tray(icon);
  tray.setToolTip('Copilot Voice Ask');
  updateTrayMenu();

  if (process.platform === 'win32') {
    tray.on('click', () => {
      tray.popUpContextMenu();
    });
  }
}

function updateTrayMenu() {
  if (!tray) return;

  const statusLabel = activeCall
    ? `🎙️ On Call: ${activeCall.topic}`
    : callQueue.length > 0
    ? `📞 ${callQueue.length} call(s) waiting`
    : '● Ready';

  const template = [
    {
      label: 'Copilot Voice Ask',
      enabled: false,
    },
    { type: 'separator' },
    {
      label: statusLabel,
      enabled: false,
    },
  ];

  if (callQueue.length > 0) {
    template.push({
      label: `View Queue (${callQueue.length})`,
      click: () => showHistoryWindow(),
    });
  }

  template.push(
    {
      label: 'Call History',
      click: () => showHistoryWindow(),
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => app.quit(),
    }
  );

  const contextMenu = Menu.buildFromTemplate(template);
  tray.setContextMenu(contextMenu);
}

function createCallWindow() {
  if (callWindow) {
    callWindow.focus();
    return callWindow;
  }

  const preloadPath = path.join(__dirname, 'preload.js');

  const { screen } = require('electron');
  const primaryDisplay = screen.getPrimaryDisplay();
  const { width: screenWidth, height: screenHeight } = primaryDisplay.workAreaSize;
  
  const windowWidth = 420;
  const windowHeight = 360;

  callWindow = new BrowserWindow({
    width: windowWidth,
    height: windowHeight,
    x: Math.round((screenWidth - windowWidth) / 2),
    y: Math.round((screenHeight - windowHeight) / 2),
    resizable: false,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    transparent: false,
    vibrancy: 'hud',
    visualEffectState: 'active',
    backgroundColor: '#1e1e1e',
    hasShadow: true,
    titleBarStyle: 'hidden',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: preloadPath,
    },
  });

  callWindow.loadFile(path.join(__dirname, '../renderer/call.html'));

  callWindow.once('ready-to-show', () => {
    callWindow.show();
  });

  callWindow.on('closed', () => {
    callWindow = null;
  });

  return callWindow;
}

function showHistoryWindow() {
  if (historyWindow) {
    historyWindow.focus();
    return;
  }

  historyWindow = new BrowserWindow({
    width: 600,
    height: 500,
    title: 'Call History',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  historyWindow.loadFile(path.join(__dirname, '../renderer/history.html'));

  historyWindow.on('closed', () => {
    historyWindow = null;
  });
}

async function handleIncomingCall(callRequest) {
  console.log('Incoming call:', callRequest.topic);

  // If there's an active call, queue this one
  if (activeCall) {
    callQueue.push(callRequest);
    updateTrayMenu();
    return new Promise((resolve, reject) => {
      pendingCalls.set(callRequest.callId, { request: callRequest, resolve, reject });
    });
  }

  // Show the call notification
  return new Promise((resolve, reject) => {
    pendingCalls.set(callRequest.callId, { request: callRequest, resolve, reject });
    
    const win = createCallWindow();
    win.webContents.once('did-finish-load', () => {
      win.webContents.send('incoming-call', callRequest);
    });
  });
}

function processNextQueuedCall() {
  if (callQueue.length === 0) {
    updateTrayMenu();
    return;
  }

  const nextCall = callQueue.shift();
  const pending = pendingCalls.get(nextCall.callId);
  
  if (pending) {
    const win = createCallWindow();
    win.webContents.once('did-finish-load', () => {
      win.webContents.send('incoming-call', nextCall);
    });
  }
  
  updateTrayMenu();
}

// IPC Handlers
ipcMain.handle('accept-call', async (event, callId) => {
  const pending = pendingCalls.get(callId);
  if (!pending) return;

  activeCall = pending.request;
  updateTrayMenu();

  if (callWindow) {
    callWindow.setSize(340, 320);
    callWindow.center();
    callWindow.webContents.send('call-started', callId);
  }
});

ipcMain.handle('deny-call', async (event, callId) => {
  const pending = pendingCalls.get(callId);
  if (!pending) return;

  pendingCalls.delete(callId);
  
  historyDB.saveCall({
    ...pending.request,
    status: 'denied',
    endedAt: Date.now(),
  });

  pending.resolve({
    status: 'denied',
    error: 'User denied the call',
  });

  if (callWindow) {
    callWindow.close();
  }

  processNextQueuedCall();
});

ipcMain.handle('end-call', async (event, callId, result) => {
  const pending = pendingCalls.get(callId);
  if (!pending) {
    console.log(`⚠️ end-call: No pending call found for ${callId}`);
    return;
  }

  console.log(`📞 Ending call ${callId}`);
  console.log(`   Result:`, JSON.stringify(result).slice(0, 500));

  pendingCalls.delete(callId);
  activeCall = null;

  closeActiveSession();

  historyDB.saveCall({
    ...pending.request,
    status: 'completed',
    result,
    endedAt: Date.now(),
  });

  const response = {
    status: 'completed',
    ...result,
  };
  console.log(`   Resolving with:`, JSON.stringify(response).slice(0, 500));

  pending.resolve(response);

  if (callWindow) {
    callWindow.close();
  }

  processNextQueuedCall();
});

ipcMain.handle('get-history', async () => {
  return historyDB.getHistory();
});

ipcMain.handle('get-queue', async () => {
  return callQueue;
});

// HTTP API Server
function startAPIServer() {
  const expressApp = express();
  expressApp.use(express.json());

  // Health check
  expressApp.get('/api/status', (req, res) => {
    res.json({
      status: 'running',
      activeCall: activeCall ? { callId: activeCall.callId, topic: activeCall.topic } : null,
      queueLength: callQueue.length,
    });
  });

  // Initiate a call (from CLI)
  expressApp.post('/api/call', async (req, res) => {
    try {
      const callRequest = {
        callId: req.body.callId || uuidv4(),
        topic: req.body.topic,
        context: req.body.context,
        questions: req.body.questions || [],
        timestamp: Date.now(),
      };

      const result = await handleIncomingCall(callRequest);
      res.json(result);
    } catch (error) {
      res.status(500).json({
        status: 'error',
        error: error.message,
      });
    }
  });

  // Get call queue
  expressApp.get('/api/queue', (req, res) => {
    res.json({
      currentCall: activeCall,
      queued: callQueue,
    });
  });

  // Get call history
  expressApp.get('/api/history', (req, res) => {
    res.json({
      calls: historyDB.getHistory(),
    });
  });

  httpServer = expressApp.listen(API_PORT, '127.0.0.1', () => {
    console.log(`Copilot Voice Ask API server running on http://127.0.0.1:${API_PORT}`);
  });

  httpServer.on('error', (error) => {
    console.error('Failed to start API server:', error);
  });
}

// App lifecycle
app.whenReady().then(async () => {
  const micAccess = await requestMicrophoneAccess();
  if (!micAccess) {
    console.warn('⚠️ Microphone access not granted - voice calls will not work');
  }
  
  createTray();
  startAPIServer();
  registerVoiceHandlers();
  console.log('Copilot Voice Ask started');
});

app.on('window-all-closed', (e) => {
  e.preventDefault();
});

app.on('before-quit', async () => {
  if (httpServer) {
    httpServer.close();
  }
});
