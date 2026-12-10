// --- Debug Logger ---
const DebugLogger = {
    logs: [],
    init() {
        const origLog = console.log;
        const origError = console.error;
        const origWarn = console.warn;
        
        const formatArg = (a) => {
            if (a instanceof Error) return `${a.name}: ${a.message}`;
            try { return typeof a === 'object' ? JSON.stringify(a) : a; } 
            catch(e) { return String(a); }
        };

        console.log = (...args) => {
            this.logs.push(`[LOG] ${new Date().toISOString()}: ${args.map(formatArg).join(' ')}`);
            origLog.apply(console, args);
        };
        
        console.warn = (...args) => {
            this.logs.push(`[WARN] ${new Date().toISOString()}: ${args.map(formatArg).join(' ')}`);
            origWarn.apply(console, args);
        };

        console.error = (...args) => {
            this.logs.push(`[ERR] ${new Date().toISOString()}: ${args.map(formatArg).join(' ')}`);
            origError.apply(console, args);
        };

        window.addEventListener('error', (e) => {
            this.logs.push(`[UNHANDLED] ${new Date().toISOString()}: ${e.message} at ${e.filename}:${e.lineno}`);
        });

        window.addEventListener('unhandledrejection', (e) => {
            this.logs.push(`[PROMISE] ${new Date().toISOString()}: ${e.reason}`);
        });
    },
    export() {
        if (this.logs.length === 0) {
            alert('Логов нет');
            return;
        }
        const blob = new Blob([this.logs.join('\n')], {type: 'text/plain'});
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `jira_ranker_logs_${new Date().getTime()}.txt`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }
};
DebugLogger.init();

// --- App State ---
const AppState = {
    settings: {
        url: 'https://jirabs.redelephant.ru',
        pat: '',
        jql: 'project = "DO" AND component in ("АРМ Мониторинг", "КМ C++", Криптомодуль, ЦР, "ЦР МС", "Эмулятор ПлЦР") and status = "Готово к анализу"',
        rankField: 'customfield_16080',
        rankOrder: 'ASC'
    },
    tasks: [],
    modifiedTasks: new Map(), // key -> new rank
    isDirty: false,
    useMock: false,
    sortableInstance: null,
    isSyncing: false
};

// --- Utils ---
function getEl(id) { return document.getElementById(id); }
function q(selector) { return document.querySelector(selector); }
function qa(selector) { return document.querySelectorAll(selector); }

// --- Initialization ---
function init() {
    loadSettings();
    bindEvents();
    if (AppState.useMock || (AppState.settings.url && AppState.settings.pat && AppState.settings.rankField)) {
        switchTab('queue');
        fetchTasks();
    } else {
        switchTab('settings');
    }
}

// --- Navigation & UI ---
function bindEvents() {
    qa('.nav-btn').forEach(btn => {
        btn.addEventListener('click', (e) => switchTab(e.target.dataset.tab));
    });

    getEl('btn-save-settings').addEventListener('click', saveSettings);
    getEl('btn-reset-settings').addEventListener('click', resetSettings);
    getEl('toggle-pat').addEventListener('click', togglePatVisibility);
    getEl('btn-check-conn').addEventListener('click', checkConnection);

    // PAT Help Events
    getEl('pat-help-link').addEventListener('click', (e) => {
        e.preventDefault();
        getEl('pat-help-text').classList.toggle('hidden');
    });
    getEl('btn-open-pat-page').addEventListener('click', () => {
        let url = getEl('set-url').value.trim();
        if (url.endsWith('/')) url = url.slice(0, -1);
        if (!url) {
            alert('Сначала укажите базовый URL вашей Jira.');
            return;
        }
        const patUrl = `${url}/secure/ViewProfile.jspa?selectedTab=com.atlassian.pats.pats-plugin:jira-user-personal-access-tokens`;
        const a = document.createElement('a');
        a.href = patUrl;
        a.target = '_blank';
        a.click();
    });

    getEl('btn-refresh').addEventListener('click', fetchTasks);
    getEl('btn-apply').addEventListener('click', applyPriorities);
    getEl('btn-cancel').addEventListener('click', cancelChanges);

    // Search Events
    getEl('search-input').addEventListener('input', applySearchFilter);
    getEl('btn-search-prev').addEventListener('click', () => navigateSearch('prev'));
    getEl('btn-search-next').addEventListener('click', () => navigateSearch('next'));

    // Debug Events
    getEl('btn-debug-export').addEventListener('click', () => DebugLogger.export());
}

function switchTab(tabId) {
    qa('.nav-btn').forEach(btn => btn.classList.remove('active'));
    q(`.nav-btn[data-tab="${tabId}"]`).classList.add('active');
    
    qa('.tab-content').forEach(content => content.classList.remove('active'));
    getEl(tabId).classList.add('active');
}

function togglePatVisibility() {
    const input = getEl('set-pat');
    input.type = input.type === 'password' ? 'text' : 'password';
}

function updateDirtyIndicator() {
    const indicator = getEl('unsaved-indicator');
    const btnCancel = getEl('btn-cancel');
    if (AppState.isDirty || AppState.modifiedTasks.size > 0) {
        indicator.classList.remove('hidden');
        btnCancel.classList.remove('hidden');
    } else {
        indicator.classList.add('hidden');
        btnCancel.classList.add('hidden');
    }
}

function cancelChanges() {
    if (!confirm('Отменить все несохраненные перемещения и вернуть список к исходному состоянию?')) return;
    
    // Очищаем кэш изменений
    AppState.modifiedTasks.clear();
    AppState.isDirty = false;
    
    // Сбрасываем индикаторы и перерисовываем оригинальный массив
    updateDirtyIndicator();
    sortTasksInitial(); // На всякий случай пересортировываем
    renderTasks();      // Перерисовывает DOM в оригинальном порядке
}

function setProgress(current, total, text = '') {
    const container = getEl('progress-container');
    const bar = getEl('progress-bar');
    const textEl = getEl('progress-text');
    
    if (total === 0) {
        container.classList.add('hidden');
        return;
    }
    
    container.classList.remove('hidden');
    const percent = Math.round((current / total) * 100);
    bar.style.width = `${percent}%`;
    textEl.textContent = text || `${current}/${total}`;
}

// --- Settings ---
function loadSettings() {
    const saved = localStorage.getItem('jira_ranker_settings');
    if (saved) {
        try {
            AppState.settings = { ...AppState.settings, ...JSON.parse(saved) };
        } catch (e) {
            console.error('Failed to parse settings', e);
        }
    }
    getEl('set-url').value = AppState.settings.url;
    getEl('set-pat').value = AppState.settings.pat;
    getEl('set-jql').value = AppState.settings.jql;
    getEl('set-rank-field').value = AppState.settings.rankField;
    getEl('set-rank-order').value = AppState.settings.rankOrder || 'ASC';
    AppState.useMock = AppState.settings.testMode === true;
    getEl('set-test-mode').checked = AppState.useMock;
}

function saveSettings() {
    let url = getEl('set-url').value.trim();
    if (url.endsWith('/')) url = url.slice(0, -1);

    let rawRankField = getEl('set-rank-field').value.trim();
    // Автоматически преобразуем формат cf[16080] в API-формат customfield_16080
    const cfMatch = rawRankField.match(/^cf\[(\d+)\]$/i);
    if (cfMatch) rawRankField = `customfield_${cfMatch[1]}`;

    AppState.settings = {
        url: url,
        pat: getEl('set-pat').value.trim(),
        jql: getEl('set-jql').value.trim(),
        rankField: rawRankField,
        rankOrder: getEl('set-rank-order').value,
        testMode: getEl('set-test-mode').checked
    };
    AppState.useMock = AppState.settings.testMode;
    localStorage.setItem('jira_ranker_settings', JSON.stringify(AppState.settings));
    alert('Настройки сохранены');
    
    if (AppState.useMock || (AppState.settings.url && AppState.settings.pat)) {
        switchTab('queue');
        fetchTasks();
    }
}

function resetSettings() {
    if (confirm('Сбросить все настройки по умолчанию?')) {
        localStorage.removeItem('jira_ranker_settings');
        location.reload();
    }
}

// --- API Layer ---
async function apiRequest(endpoint, method = 'GET', body = null) {
    if (!AppState.settings.url || !AppState.settings.pat) {
        throw new Error('Отсутствуют параметры подключения');
    }
    
    const headers = {
        'Authorization': `Bearer ${AppState.settings.pat}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'X-Atlassian-Token': 'no-check',
        'X-Requested-With': 'XMLHttpRequest'
    };

    const options = { method, headers };
    if (body) options.body = JSON.stringify(body);

    const url = `${AppState.settings.url}${endpoint}`;
    console.log(`[NETWORK] ${method} ${url}`, body ? JSON.stringify(body) : '');

    const res = await fetch(url, options);
    if (!res.ok) {
        const text = await res.text();
        console.error(`[NETWORK ERROR] ${res.status}`, text);
        throw new Error(`HTTP Error ${res.status}: ${text}`);
    }
    return method !== 'PUT' ? res.json() : null;
}

async function checkConnection() {
    const statusEl = getEl('conn-status');
    statusEl.textContent = 'Проверка...';
    statusEl.className = '';
    

    const tempUrl = getEl('set-url').value.trim();
    const tempPat = getEl('set-pat').value.trim();
    
    if(!tempUrl || !tempPat) {
        statusEl.textContent = 'Укажите URL и PAT';
        statusEl.className = 'status-error';
        return;
    }

    try {
        const headers = { 'Authorization': `Bearer ${tempPat}`, 'Accept': 'application/json' };
        const res = await fetch(`${tempUrl}/rest/api/2/myself`, { headers });
        if (res.ok) {
            const data = await res.json();
            statusEl.textContent = `Успешно: ${data.displayName || data.name}`;
            statusEl.className = 'status-success';
        } else {
            statusEl.textContent = `Ошибка ${res.status}`;
            statusEl.className = 'status-error';
            console.error('Check Connection Failed:', res.status, await res.text());
        }
    } catch (e) {
        statusEl.textContent = `Ошибка соединения: ${e.message}`;
        statusEl.className = 'status-error';
        console.error('Check Connection Exception:', e);
    }
}

// --- Data Fetching & Parsing ---
async function fetchTasks() {
    if (AppState.isDirty && !confirm('Есть несохраненные изменения. Сбросить их и обновить список?')) {
        return;
    }

    getEl('btn-refresh').textContent = 'Загрузка...';
    getEl('btn-refresh').disabled = true;
    
    AppState.tasks = [];
    AppState.modifiedTasks.clear();
    AppState.isDirty = false;
    updateDirtyIndicator();
    setProgress(0, 0);

    if (AppState.useMock) {
        AppState.tasks = Array.from({ length: 50 }, (_, index) => {
            const number = index + 1;
            return {
                key: `TEST-${String(number).padStart(3, '0')}`,
                summary: [
                    'Подготовить отчет по мониторингу', 'Обновить интеграцию с Jira',
                    'Проверить обработку очереди событий', 'Исправить отображение приоритета',
                    'Добавить проверку входных данных'
                ][index % 5] + ` — пример ${number}`,
                issuetype: index % 7 === 0 ? 'Bug' : 'Task',
                status: ['К выполнению', 'В работе', 'Готово к анализу'][index % 3],
                created: new Date(Date.UTC(2025, 0, 1 + index)).toISOString(),
                rank: number * 10,
                isSubtask: false,
                parentKey: null,
                parentSummary: null
            };
        });
        sortTasks();
        renderTasks();
        getEl('btn-refresh').textContent = 'Обновить список';
        getEl('btn-refresh').disabled = false;
        return;
    }

    const fields = ['issuekey', 'summary', 'status', 'issuetype'];
    if (AppState.settings.rankField) fields.push(AppState.settings.rankField);

    try {
        let startAt = 0;
        const maxResults = 100;
        let isLast = false;
        let allIssues = [];

        while (!isLast && allIssues.length < 300) {
            const body = { jql: AppState.settings.jql, startAt, maxResults, fields };
            const data = await apiRequest('/rest/api/2/search', 'POST', body);
            
            if (data.issues) allIssues = allIssues.concat(data.issues);
            
            if (allIssues.length >= data.total || allIssues.length >= 300) {
                isLast = true;
            } else {
                startAt += maxResults;
            }
        }
        
        if (allIssues.length >= 300) {
            console.warn('Reached 300 items hard limit.');
            alert('Внимание: Достигнут лимит в 300 задач. Возможно, выгружены не все данные. Уточните JQL.');
        }
        AppState.tasks = allIssues.map(issue => mapIssueData(issue));

        sortTasks();
        renderTasks();

    } catch (e) {
        console.error('Error fetching tasks:', e);
        alert(`Ошибка загрузки: ${e.message}`);
    } finally {
        getEl('btn-refresh').textContent = 'Обновить список';
        getEl('btn-refresh').disabled = false;
    }
}

function mapIssueData(issue) {
    const fields = issue.fields || {};
    const rawRank = fields[AppState.settings.rankField];
    
    return {
        key: issue.key,
        summary: fields.summary,
        issuetype: fields.issuetype?.name || 'Task',
        status: fields.status?.name || 'Unknown',
        created: fields.created,
        rank: typeof rawRank === 'number' ? rawRank : null,
        isSubtask: !!fields.parent,
        parentKey: fields.parent?.key || null,
        parentSummary: fields.parent?.fields?.summary || null
    };
}

function sortTasks() {
    AppState.tasks.sort((a, b) => {
        const rankA = AppState.modifiedTasks.has(a.key) ? AppState.modifiedTasks.get(a.key) : a.rank;
        const rankB = AppState.modifiedTasks.has(b.key) ? AppState.modifiedTasks.get(b.key) : b.rank;

        if (rankA !== null && rankB !== null) {
            if (rankA !== rankB) {
                return AppState.settings.rankOrder === 'DESC' ? rankB - rankA : rankA - rankB;
            }
        } else if (rankA !== null) return -1;
        else if (rankB !== null) return 1;
        
        const dateA = a.created ? new Date(a.created).getTime() : 0;
        const dateB = b.created ? new Date(b.created).getTime() : 0;
        if (dateA !== dateB) return dateA - dateB;
        
        return a.key.localeCompare(b.key);
    });
}

// --- Rendering ---
function renderTasks() {
    sortTasks();
    const listEl = getEl('task-list');
    listEl.innerHTML = '';
    const mainCountEl = getEl('main-task-count');
    if (mainCountEl) mainCountEl.textContent = AppState.tasks.length;

    AppState.tasks.forEach(task => {
        const card = document.createElement('div');
        card.className = `task-card ${task.isSubtask ? 'is-subtask' : ''}`;
        card.dataset.key = task.key;
        
        const displayRank = AppState.modifiedTasks.has(task.key) 
            ? AppState.modifiedTasks.get(task.key) 
            : task.rank;
        const rankStr = displayRank !== null ? Math.round(displayRank * 100) / 100 : '—';

        let parentHtml = '';
        if (task.isSubtask) {
            parentHtml = `<div class="task-parent" title="${task.parentSummary}">⬆ ${task.parentKey}: ${task.parentSummary}</div>`;
        }

        const url = `${AppState.settings.url}/browse/${task.key}`;
        
        card.innerHTML = `
            <div class="task-header">
                <a href="${url}" target="_blank" class="task-key">${task.key}</a>
                <span class="task-type">${task.issuetype}</span>
                <span class="task-status">${task.status}</span>
                <span class="task-rank" title="Rank">${rankStr}</span>
            </div>
            <div class="task-summary" title="${task.summary.replace(/"/g, '&quot;')}">${task.summary}</div>
            ${parentHtml}
        `;
        listEl.appendChild(card);
    });

    initSortable();
    applySearchFilter();
}

function initSortable() {
    const listEl = getEl('task-list');
    if (AppState.sortableInstance) AppState.sortableInstance.destroy();
    
    AppState.sortableInstance = new Sortable(listEl, {
        animation: 150,
        ghostClass: 'sortable-ghost',
        forceFallback: true,
        scroll: true,
        scrollSensitivity: 100, // Пиксели от края экрана для старта скролла
        scrollSpeed: 20, // Скорость скролла
        bubbleScroll: true, // Позволяет скроллить весь документ (window)
        onEnd: handleDragEnd
    });
}

// --- Search ---
let searchMatches = [];
let currentSearchIndex = -1;

function applySearchFilter() {
    const searchInput = getEl('search-input');
    const controls = getEl('search-controls');
    const counter = getEl('search-counter');
    
    if (!searchInput || !controls) return;
    const query = searchInput.value.toLowerCase().trim();

    searchMatches = [];
    currentSearchIndex = -1;

    const cards = Array.from(getEl('task-list').children);
    
    if (!query) {
        cards.forEach(card => card.classList.remove('search-dimmed', 'search-highlight'));
        controls.classList.add('hidden');
        return;
    }

    cards.forEach(card => {
        const text = card.textContent.toLowerCase();
        if (text.includes(query)) {
            card.classList.remove('search-dimmed');
            searchMatches.push(card);
        } else {
            card.classList.add('search-dimmed');
            card.classList.remove('search-highlight');
        }
    });

    if (searchMatches.length > 0) {
        controls.classList.remove('hidden');
        counter.textContent = `Найдено: ${searchMatches.length}`;
    } else {
        controls.classList.remove('hidden');
        counter.textContent = `0 / 0`;
    }
}

function navigateSearch(direction) {
    if (searchMatches.length === 0) return;
    
    if (direction === 'next') {
        currentSearchIndex = (currentSearchIndex + 1) % searchMatches.length;
    } else {
        currentSearchIndex = currentSearchIndex <= 0 ? searchMatches.length - 1 : currentSearchIndex - 1;
    }

    const targetCard = searchMatches[currentSearchIndex];
    getEl('search-counter').textContent = `${currentSearchIndex + 1} / ${searchMatches.length}`;
    
    targetCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
    
    searchMatches.forEach(c => c.classList.remove('search-highlight'));
    targetCard.classList.add('search-highlight');
    // Убираем подсветку через секунду
    setTimeout(() => {
        if (targetCard.classList.contains('search-highlight')) {
            targetCard.classList.remove('search-highlight');
        }
    }, 1000);
}

// --- Math & Normalization ---
function handleDragEnd(evt) {
    if (evt.oldIndex === evt.newIndex) return;

    AppState.isDirty = true;
    updateDirtyIndicator();

    const keysInOrder = Array.from(getEl('task-list').children).map(el => el.dataset.key);
    const movedKey = evt.item.dataset.key;
    const newIdx = evt.newIndex;

    const getRank = (key) => {
        if (!key) return null;
        if (AppState.modifiedTasks.has(key)) return AppState.modifiedTasks.get(key);
        const t = AppState.tasks.find(x => x.key === key);
        return t ? t.rank : null;
    };

    let prevKey = newIdx > 0 ? keysInOrder[newIdx - 1] : null;
    let nextKey = newIdx < keysInOrder.length - 1 ? keysInOrder[newIdx + 1] : null;

    let rPrev = getRank(prevKey);
    let rNext = getRank(nextKey);
    let rNew;

    if (rPrev !== null && rNext !== null) {
        rNew = Math.floor((rPrev + rNext) / 2);
    } else if (rNext !== null) {
        // Вставка в самое начало
        if (AppState.settings.rankOrder === 'DESC') {
            rNew = rNext + 10;
        } else {
            rNew = rNext > 10 ? rNext - 10 : Math.floor(rNext / 2);
        }
    } else if (rPrev !== null) {
        // Вставка в самый конец
        if (AppState.settings.rankOrder === 'DESC') {
            rNew = rPrev > 10 ? rPrev - 10 : Math.floor(rPrev / 2);
        } else {
            rNew = rPrev + 10;
        }
    } else {
        rNew = 10;
    }

    console.log(`Moved ${movedKey}: R_prev=${rPrev}, R_next=${rNext} => R_new=${rNew}`);
    AppState.modifiedTasks.set(movedKey, rNew);
    
    if ((rPrev !== null && Math.abs(rNew - rPrev) <= 1) || 
        (rNext !== null && Math.abs(rNext - rNew) <= 1)) {
        console.log('Triggering auto-reindexing due to collision');
        normalizeQueue(false);
    }

    renderTasks();
}

function normalizeQueue(forceRender = true) {
    console.log('Normalizing queue...');
    const keysInOrder = Array.from(getEl('task-list').children).map(el => el.dataset.key);
    
    // Оставляем только те задачи, у которых уже есть ранг (исходный или присвоенный перетаскиванием)
    const rankedKeys = keysInOrder.filter(key => {
        const originalRank = AppState.tasks.find(t => t.key === key)?.rank;
        const pendingRank = AppState.modifiedTasks.has(key) ? AppState.modifiedTasks.get(key) : originalRank;
        return pendingRank !== null && pendingRank !== undefined;
    });

    let currentRank = AppState.settings.rankOrder === 'DESC' ? rankedKeys.length * 10 : 10;
    const step = AppState.settings.rankOrder === 'DESC' ? -10 : 10;
    let changesMade = false;

    rankedKeys.forEach(key => {
        const originalRank = AppState.tasks.find(t => t.key === key)?.rank;
        const pendingRank = AppState.modifiedTasks.has(key) ? AppState.modifiedTasks.get(key) : originalRank;
        
        if (pendingRank !== currentRank) {
            AppState.modifiedTasks.set(key, currentRank);
            changesMade = true;
        }
        currentRank += step;
    });

    if (changesMade) {
        AppState.isDirty = true;
        updateDirtyIndicator();
        if (forceRender) renderTasks();
    }
}

// --- Syncing ---
async function applyPriorities() {
    if (AppState.modifiedTasks.size === 0) {
        alert('Нет изменений для сохранения');
        return;
    }

    if (AppState.isSyncing) return;
    AppState.isSyncing = true;
    getEl('btn-apply').disabled = true;

    const updates = Array.from(AppState.modifiedTasks.entries()).map(([key, newRank]) => ({ key, newRank }));
    const total = updates.length;
    let completed = 0;
    let hasErrors = false;

    console.log(`Applying priorities for ${total} tasks...`);
    setProgress(0, total, 'Подготовка...');

    const concurrency = 4;
    const executeBatch = async (batch) => {
        const promises = batch.map(async (update) => {
            const body = { fields: { [AppState.settings.rankField]: update.newRank } };
            
            try {
                if (AppState.useMock) {
                    console.log(`[MOCK] PUT /rest/api/2/issue/${update.key}`, body);
                    await new Promise(r => setTimeout(r, 200)); // Simulate network delay
                } else {
                    await apiRequest(`/rest/api/2/issue/${update.key}`, 'PUT', body);
                }
                
                const task = AppState.tasks.find(t => t.key === update.key);
                if (task) task.rank = update.newRank;
                AppState.modifiedTasks.delete(update.key);
            } catch (err) {
                console.error(`Error updating ${update.key}:`, err);
                hasErrors = true;
            } finally {
                completed++;
                setProgress(completed, total);
            }
        });
        await Promise.all(promises);
    };

    for (let i = 0; i < total; i += concurrency) {
        const batch = updates.slice(i, i + concurrency);
        await executeBatch(batch);
    }

    AppState.isSyncing = false;
    getEl('btn-apply').disabled = false;
    
    if (hasErrors) {
        alert('Некоторые задачи не удалось обновить. Скачайте логи отладки для проверки.');
    } else {
        console.log('All priorities applied successfully.');
        AppState.isDirty = false;
    }
    
    updateDirtyIndicator();
    
    setTimeout(() => {
        setProgress(0, 0);
        sortTasksInitial();
        renderTasks();
    }, 1000);
}

document.addEventListener('DOMContentLoaded', init);
