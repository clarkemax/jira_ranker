const { app, BrowserWindow } = require('electron');
const path = require('path');

function createWindow () {
  const mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    autoHideMenuBar: true, // Скрываем верхнее меню разработчика
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      // ВАЖНО: Отключаем webSecurity для обхода CORS. 
      // Это позволит локальному приложению делать запросы к Jira.
      webSecurity: false 
    }
  });

  // Перехватываем все запросы и удаляем заголовки Origin и Referer,
  // чтобы Jira воспринимала запрос как от бэкенд-скрипта (Postman/Python),
  // а не от браузера, что полностью отключает XSRF-проверки.
  mainWindow.webContents.session.webRequest.onBeforeSendHeaders(
    (details, callback) => {
      delete details.requestHeaders['Origin'];
      delete details.requestHeaders['Referer'];
      details.requestHeaders['User-Agent'] = 'JiraRanker-Desktop-App/1.0';
      callback({ requestHeaders: details.requestHeaders });
    }
  );

  // Открываем все внешние ссылки (target="_blank") в браузере по умолчанию ОС
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http')) {
      require('electron').shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  // На всякий случай перехватываем и обычные переходы по ссылкам
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith('http')) {
      event.preventDefault();
      require('electron').shell.openExternal(url);
    }
  });

  mainWindow.loadFile('index.html');
}

// Игнорируем ошибки сертификатов (иногда бывает в корпоративных сетях с self-signed сертификатами)
app.commandLine.appendSwitch('ignore-certificate-errors');

app.whenReady().then(() => {
  createWindow();

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') app.quit();
});
