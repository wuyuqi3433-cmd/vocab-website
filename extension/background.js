const API = 'http://localhost:3000';

const STOPWORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'and', 'or', 'but', 'of', 'to', 'in', 'on', 'at', 'for', 'with',
  'this', 'that', 'these', 'those', 'it', 'its', 'as', 'by', 'from',
  'he', 'she', 'they', 'we', 'you', 'i', 'his', 'her', 'their', 'our',
  'not', 'no', 'do', 'does', 'did', 'have', 'has', 'had', 'will', 'would',
  'can', 'could', 'should', 'may', 'might', 'shall', 'if', 'then', 'than',
  'so', 'such', 'about', 'into', 'over', 'after', 'before', 'up', 'out',
]);

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'add-to-vocab',
      title: '加入生词本：「%s」',
      contexts: ['selection'],
    });
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== 'add-to-vocab') return;
  const word = (info.selectionText || '').trim().split(/\s+/)[0].toLowerCase();
  if (!word) return;
  if (STOPWORDS.has(word) || word.length < 3 || !/^[a-z'-]+$/.test(word)) {
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icon.png',
      title: '背单词',
      message: `「${word}」不是有效的英文单词`,
    });
    return;
  }

  try {
    const res = await fetch(`${API}/api/capture`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ word }),
    });
    const data = await res.json();

    let message;
    if (!res.ok) {
      message = `采集失败：${data.error || '请确认背单词服务已启动'}`;
    } else if (data.added) {
      message = `「${data.word}」已加入生词本`;
    } else {
      message = `「${data.word}」已在生词本中`;
    }
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icon.png',
      title: '背单词',
      message,
    });
  } catch (_) {
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icon.png',
      title: '背单词',
      message: "连接失败：请先启动百词斩服务",
    });
  }
});
