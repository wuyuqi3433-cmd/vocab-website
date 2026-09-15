const API = 'http://localhost:3000';

async function init() {
  const status = document.getElementById('status');
  const list = document.getElementById('list');
  try {
    const decks = await (await fetch(`${API}/api/decks`)).json();
    const deck = decks.find((d) => d.name === '生词本');
    if (!deck || !deck.total_words) {
      status.textContent = '还没有生词。在网页上选中单词 → 右键 → 加入生词本';
      return;
    }
    status.textContent = `共 ${deck.total_words} 个生词`;

    const words = await (await fetch(`${API}/api/decks/${deck.id}/words`)).json();
    // 最近 15 个生词（id 即创建顺序，倒序取最新）
    const recent = words.slice().sort((a, b) => b.id - a.id).slice(0, 15);
    for (const w of recent) {
      const li = document.createElement('li');
      const head = document.createElement('b');
      head.textContent = w.headword;
      const cn = document.createElement('span');
      cn.className = 'cn';
      cn.textContent = '…';
      li.append(head, cn);
      list.appendChild(li);
      fetch(`${API}/api/lookup/${encodeURIComponent(w.headword)}`)
        .then((r) => r.json())
        .then((d) => {
          cn.textContent =
            d.cn?.translation ? d.cn.translation.split('\n')[0].slice(0, 20) : '';
        });
    }
  } catch (_) {
    status.textContent = '无法连接背单词服务，请先启动（桌面双击「背单词」）';
  }
}

init();
