// Глобальные переменные
let currentUser = null;
let allTasks = [];

// DOM элементы
const tasksContainer = document.getElementById('tasks-list');
const usernameSpan = document.getElementById('username-display');
const logoutBtn = document.getElementById('logout-btn');
const createTaskBtn = document.getElementById('create-task');

// Вспомогательные функции
async function apiFetch(url, options = {}) {
    const res = await fetch(url, options);
    if (res.status === 401) {
        window.location.href = '/login.html';
        throw new Error('Unauthorized');
    }
    return res.json();
}

async function loadTasks() {
    const tasks = await apiFetch('/api/tasks');
    allTasks = tasks;
    renderTasks();
}

function renderTasks() {
    // Основные задачи (parent_id === null)
    const mainTasks = allTasks.filter(t => t.parent_id === null);
    tasksContainer.innerHTML = mainTasks.map(task => renderTaskCard(task)).join('');
    
    // Добавляем обработчики после рендера (чтобы работали события)
    attachEventHandlers();
}

function renderTaskCard(task, isSubtask = false) {
    const subtasks = allTasks.filter(t => t.parent_id === task.id);
    const files = task.files || []; // будут загружены отдельно
    const completedClass = task.completed ? 'completed' : '';
    
    return `
        <div class="task-card ${completedClass}" data-task-id="${task.id}">
            <div class="task-header">
                <input type="checkbox" class="task-complete" ${task.completed ? 'checked' : ''}>
                <span class="task-title">${escapeHtml(task.title)}</span>
                <div class="task-actions">
                    <button class="subtask-btn" data-id="${task.id}">+ Подзадача</button>
                    <button class="delete-btn" data-id="${task.id}">✖</button>
                </div>
            </div>
            ${task.description ? `<div class="description">${escapeHtml(task.description)}</div>` : ''}
            <div class="task-meta">
                ${task.deadline ? `<span>📅 Дедлайн: ${new Date(task.deadline).toLocaleString()}</span>` : ''}
                ${task.reminder_time ? `<span>⏰ Напоминание: ${new Date(task.reminder_time).toLocaleString()}</span>` : ''}
            </div>
            <div class="files-section" id="files-${task.id}">
                <div>Файлы: <button class="add-file-btn" data-id="${task.id}">📎 Прикрепить файл</button></div>
                <div id="file-list-${task.id}" class="file-list"></div>
            </div>
            <div class="subtasks-list" id="subtasks-${task.id}">
                ${subtasks.map(sub => renderTaskCard(sub, true)).join('')}
                <div class="add-subtask-form" id="subtask-form-${task.id}" style="display: none;">
                    <input type="text" id="subtask-title-${task.id}" placeholder="Название подзадачи">
                    <input type="datetime-local" id="subtask-deadline-${task.id}" placeholder="Дедлайн (опц)">
                    <button class="save-subtask" data-parent="${task.id}">Создать</button>
                    <button class="cancel-subtask" data-parent="${task.id}">Отмена</button>
                </div>
            </div>
        </div>
    `;
}

function escapeHtml(str) {
    if (!str) return '';
    return str.replace(/[&<>]/g, function(m) {
        if (m === '&') return '&amp;';
        if (m === '<') return '&lt;';
        if (m === '>') return '&gt;';
        return m;
    });
}

async function attachEventHandlers() {
    // Чекбоксы
    document.querySelectorAll('.task-complete').forEach(cb => {
        const taskDiv = cb.closest('.task-card');
        const taskId = taskDiv.dataset.taskId;
        cb.removeEventListener('change', toggleComplete);
        cb.addEventListener('change', toggleComplete);
        async function toggleComplete(e) {
            const completed = e.target.checked;
            await apiFetch(`/api/tasks/${taskId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ completed })
            });
            await loadTasks();
        }
    });

    // Кнопки удаления
    document.querySelectorAll('.delete-btn').forEach(btn => {
        btn.removeEventListener('click', deleteTask);
        btn.addEventListener('click', deleteTask);
        async function deleteTask(e) {
            const taskId = btn.dataset.id;
            if (confirm('Удалить задачу и все подзадачи?')) {
                await apiFetch(`/api/tasks/${taskId}`, { method: 'DELETE' });
                await loadTasks();
            }
        }
    });

    // Кнопки "+ Подзадача"
    document.querySelectorAll('.subtask-btn').forEach(btn => {
        btn.removeEventListener('click', showSubtaskForm);
        btn.addEventListener('click', showSubtaskForm);
        function showSubtaskForm(e) {
            const parentId = btn.dataset.id;
            const formDiv = document.getElementById(`subtask-form-${parentId}`);
            if (formDiv) formDiv.style.display = 'flex';
        }
    });

    // Сохранение подзадачи
    document.querySelectorAll('.save-subtask').forEach(btn => {
        btn.removeEventListener('click', saveSubtask);
        btn.addEventListener('click', saveSubtask);
        async function saveSubtask(e) {
            const parentId = btn.dataset.parent;
            const titleInput = document.getElementById(`subtask-title-${parentId}`);
            const deadlineInput = document.getElementById(`subtask-deadline-${parentId}`);
            const title = titleInput.value.trim();
            if (!title) return alert('Введите название подзадачи');
            await apiFetch('/api/tasks', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    parent_id: parentId,
                    title: title,
                    deadline: deadlineInput.value || null
                })
            });
            titleInput.value = '';
            deadlineInput.value = '';
            document.getElementById(`subtask-form-${parentId}`).style.display = 'none';
            await loadTasks();
        }
    });

    // Отмена подзадачи
    document.querySelectorAll('.cancel-subtask').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const parentId = btn.dataset.parent;
            document.getElementById(`subtask-form-${parentId}`).style.display = 'none';
        });
    });

    // Прикрепление файлов
    document.querySelectorAll('.add-file-btn').forEach(btn => {
        btn.removeEventListener('click', attachFile);
        btn.addEventListener('click', attachFile);
        async function attachFile(e) {
            const taskId = btn.dataset.id;
            const input = document.createElement('input');
            input.type = 'file';
            input.onchange = async () => {
                if (input.files.length) {
                    const formData = new FormData();
                    formData.append('file', input.files[0]);
                    await fetch(`/api/tasks/${taskId}/files`, {
                        method: 'POST',
                        body: formData
                    });
                    await loadFilesForTask(taskId);
                }
            };
            input.click();
        }
    });
    
    // Загрузка списка файлов для каждой задачи
    for (const task of allTasks) {
        await loadFilesForTask(task.id);
    }
}

async function loadFilesForTask(taskId) {
    const files = await apiFetch(`/api/tasks/${taskId}/files`);
    const fileListDiv = document.getElementById(`file-list-${taskId}`);
    if (fileListDiv) {
        fileListDiv.innerHTML = files.map(file => `
            <div class="file-item">
                <a class="file-link" data-file-id="${file.id}" data-filename="${file.filename}">📄 ${escapeHtml(file.originalname)}</a>
                <button class="file-delete" data-file-id="${file.id}">✖</button>
            </div>
        `).join('');
        
        // Обработчики скачивания
        document.querySelectorAll(`#file-list-${taskId} .file-link`).forEach(link => {
            link.removeEventListener('click', downloadFile);
            link.addEventListener('click', downloadFile);
            async function downloadFile(e) {
                const fileId = link.dataset.fileId;
                window.open(`/api/files/${fileId}/download`, '_blank');
            }
        });
        // Обработчики удаления файлов
        document.querySelectorAll(`#file-list-${taskId} .file-delete`).forEach(del => {
            del.removeEventListener('click', deleteFile);
            del.addEventListener('click', deleteFile);
            async function deleteFile(e) {
                const fileId = del.dataset.fileId;
                if (confirm('Удалить файл?')) {
                    await apiFetch(`/api/files/${fileId}`, { method: 'DELETE' });
                    await loadFilesForTask(taskId);
                }
            }
        });
    }
}

// Создание новой задачи
createTaskBtn.onclick = async () => {
    const title = document.getElementById('task-title').value.trim();
    const description = document.getElementById('task-desc').value.trim();
    const deadline = document.getElementById('task-deadline').value;
    const reminder = document.getElementById('task-reminder').value;
    if (!title) return alert('Введите название задачи');
    await apiFetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            title, description, deadline: deadline || null, reminder_time: reminder || null
        })
    });
    document.getElementById('task-title').value = '';
    document.getElementById('task-desc').value = '';
    document.getElementById('task-deadline').value = '';
    document.getElementById('task-reminder').value = '';
    await loadTasks();
};

// Выход
logoutBtn.onclick = async () => {
    await fetch('/api/logout', { method: 'POST' });
    window.location.href = '/login.html';
};

// Проверка авторизации и загрузка
async function init() {
    const auth = await fetch('/api/check-auth').then(r => r.json());
    if (!auth.authenticated) {
        window.location.href = '/login.html';
        return;
    }
    usernameSpan.innerText = auth.username;
    await loadTasks();
    // Периодическая проверка напоминаний (каждые 30 сек)
    setInterval(async () => {
        const tasks = await apiFetch('/api/tasks');
        const now = new Date();
        for (const task of tasks) {
            if (task.reminder_time && !task.completed && new Date(task.reminder_time) <= now) {
                if (Notification.permission === 'granted') {
                    new Notification('Напоминание', { body: `Задача: ${task.title}` });
                } else if (Notification.permission !== 'denied') {
                    Notification.requestPermission();
                }
                // Удаляем напоминание, чтобы не спамить (опционально)
                await apiFetch(`/api/tasks/${task.id}`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ reminder_time: null })
                });
            }
        }
    }, 30000);
}

init();