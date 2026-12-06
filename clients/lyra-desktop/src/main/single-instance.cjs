function focusWindow(window) {
  if (!window || window.isDestroyed()) {
    return false;
  }

  if (window.isMinimized()) {
    window.restore();
  }

  if (!window.isVisible()) {
    window.show();
  }

  window.focus();
  return true;
}

function acquireSingleInstance(app, getMainWindow, createWindow) {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return null;
  }

  let pendingFocus = false;

  const focusOrCreateWindow = () => {
    const window = getMainWindow();

    if (focusWindow(window)) {
      pendingFocus = false;
      return;
    }

    if (app.isReady()) {
      void createWindow();
    } else {
      pendingFocus = true;
    }
  };

  app.on('second-instance', focusOrCreateWindow);

  return () => {
    if (pendingFocus) {
      focusOrCreateWindow();
    }
  };
}

module.exports = { acquireSingleInstance };
