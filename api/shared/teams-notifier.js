/**
 * ============================================
 * Microsoft Teams Notifier
 * ============================================
 *
 * ส่งข้อความเข้า Teams ผ่าน "Webhook Bot" (เช่น C-Toss Webhook Bot)
 * รูปแบบ payload:  { "text": "markdown content" }
 *
 * Environment variable:
 *   TEAMS_WEBHOOK_URL  =  https://webhookbot.c-toss.com/api/bot/webhooks/<id>
 *
 * หมายเหตุ:
 *   - C-Toss Webhook Bot รองรับ markdown ใน field "text"
 *   - ถ้าใช้ provider อื่นที่รับ payload แตกต่าง แก้ที่ฟังก์ชัน sendTeamsMessage() ได้
 */

const https = require('https');
const { URL } = require('url');

/**
 * ส่ง payload เข้า Teams Webhook
 */
function sendTeamsMessage(payload, options = {}) {
  return new Promise((resolve, reject) => {
    const webhookUrl = options.webhookUrl || process.env.TEAMS_WEBHOOK_URL;
    if (!webhookUrl) {
      return reject(new Error('TEAMS_WEBHOOK_URL is not configured in environment variables'));
    }

    let parsed;
    try {
      parsed = new URL(webhookUrl);
    } catch (e) {
      return reject(new Error('TEAMS_WEBHOOK_URL is not a valid URL'));
    }

    const data = JSON.stringify(payload);
    const requestOptions = {
      hostname: parsed.hostname,
      port: parsed.port || 443,
      path: parsed.pathname + parsed.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data)
      },
      timeout: 10000
    };

    const req = https.request(requestOptions, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        resolve({
          ok: res.statusCode >= 200 && res.statusCode < 300,
          status: res.statusCode,
          body: body
        });
      });
    });

    req.on('error', err => reject(err));
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Teams webhook request timeout (10s)'));
    });

    req.write(data);
    req.end();
  });
}

/**
 * Helper สำหรับส่ง markdown text
 */
function sendTeamsText(text, options) {
  return sendTeamsMessage({ text: text }, options);
}

/**
 * Backward-compatible alias (รับได้หลายรูปแบบ)
 */
function sendTeamsCard(payload) {
  if (typeof payload === 'string') {
    return sendTeamsText(payload);
  }
  if (payload && typeof payload === 'object' && typeof payload.text === 'string') {
    return sendTeamsMessage(payload);
  }
  if (payload && payload.attachments) {
    return sendTeamsText(adaptiveCardToText(payload));
  }
  return sendTeamsMessage(payload);
}

// ============================================
// Message Builders (Markdown format)
// ============================================

function buildPrDetectedCard(pr) {
  const time = new Date().toLocaleString('en-GB', {
    timeZone: 'Asia/Bangkok',
    dateStyle: 'medium',
    timeStyle: 'short'
  });

  const lines = [
    '🔔 **New PR Detected on Staging**',
    '',
    '**' + (pr.title || 'Untitled PR') + '**',
    '',
    '| Field | Value |',
    '| --- | --- |',
    '| **PR ID** | #' + (pr.id || '-') + ' |',
    '| **Created By** | ' + (pr.createdBy || '-') + ' |',
    '| **Source** | `' + (pr.sourceBranch || '-') + '` |',
    '| **Target** | `' + (pr.targetBranch || '-') + '` |',
    '| **Repository** | ' + (pr.repository || '-') + ' |',
    '| **Event** | ' + (pr.eventType || '-') + ' |',
    '| **Time** | ' + time + ' (Bangkok) |',
    ''
  ];

  if (pr.url) {
    lines.push('🔗 [Open in Azure DevOps](' + pr.url + ')');
    lines.push('');
  }

  lines.push('_⚙️ Phase 2 — Webhook ทำงานปกติ (ยังไม่ Auto-Approve, รอ Phase 3)_');

  return { text: lines.join('\n') };
}

function buildTestCard(triggeredBy) {
  const time = new Date().toLocaleString('en-GB', {
    timeZone: 'Asia/Bangkok',
    dateStyle: 'medium',
    timeStyle: 'short'
  });

  const text = [
    '✅ **Test Notification**',
    '',
    'Teams Webhook ทำงานปกติ ระบบ ADO Auto-Approve เชื่อมต่อกับ channel นี้ได้แล้ว',
    '',
    '| Field | Value |',
    '| --- | --- |',
    '| **Triggered By** | ' + (triggeredBy || 'Unknown') + ' |',
    '| **Phase** | Phase 2 - Webhook & Notification |',
    '| **Time** | ' + time + ' (Bangkok) |'
  ].join('\n');

  return { text: text };
}

function buildErrorCard(title, errorMessage, context) {
  const lines = [
    '⚠️ **' + title + '**',
    '',
    errorMessage,
    ''
  ];

  if (context && typeof context === 'object') {
    lines.push('| Field | Value |');
    lines.push('| --- | --- |');
    for (const [k, v] of Object.entries(context)) {
      lines.push('| **' + k + '** | ' + String(v) + ' |');
    }
  }

  return { text: lines.join('\n') };
}

function adaptiveCardToText(adaptiveCardPayload) {
  try {
    const content = adaptiveCardPayload.attachments[0].content;
    const lines = [];
    for (const block of (content.body || [])) {
      if (block.type === 'TextBlock' && block.text) {
        if (block.weight === 'Bolder') {
          lines.push('**' + block.text + '**');
        } else {
          lines.push(block.text);
        }
        lines.push('');
      } else if (block.type === 'FactSet' && Array.isArray(block.facts)) {
        for (const f of block.facts) {
          lines.push('**' + f.title + '** ' + f.value);
        }
        lines.push('');
      }
    }
    return lines.join('\n');
  } catch (e) {
    return JSON.stringify(adaptiveCardPayload);
  }
}

/**
 * Sends a message/payload to a specific Teams Webhook URL.
 */
function notifyTeams(webhookUrl, payload) {
  const urlToUse = webhookUrl || process.env.TEAMS_WEBHOOK_URL;
  if (!urlToUse) {
    return Promise.reject(new Error('Teams webhook URL is not configured'));
  }

  if (urlToUse.includes(',')) {
    const urls = urlToUse.split(',').map(u => u.trim()).filter(Boolean);
    const promises = urls.map(url => {
      return notifySingleTeams(url, payload)
        .catch(err => ({ ok: false, status: 500, body: err.message }));
    });
    return Promise.all(promises).then(results => {
      const failed = results.filter(r => !r.ok);
      if (failed.length === results.length) {
        return {
          ok: false,
          status: results[0].status,
          body: results.map(r => r.body).join(' | ')
        };
      }
      return {
        ok: true,
        status: 200,
        body: `Sent to ${results.length - failed.length}/${results.length} channels`
      };
    });
  }

  return notifySingleTeams(urlToUse, payload);
}

function notifySingleTeams(urlToUse, payload) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(urlToUse);
    } catch (e) {
      return reject(new Error('Teams webhook URL is not a valid URL'));
    }

    const payloadObj = typeof payload === 'string'
      ? { text: payload, message: markdownToTeamsHtml(payload) }
      : (payload && typeof payload === 'object' && typeof (payload.message || payload.text) === 'string'
        ? { ...payload, message: markdownToTeamsHtml(payload.message || payload.text) }
        : payload);
    const data = JSON.stringify(payloadObj);
    const options = {
      hostname: parsed.hostname,
      port: parsed.port || 443,
      path: parsed.pathname + parsed.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data)
      },
      timeout: 10000
    };

    const req = https.request(options, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        resolve({
          ok: res.statusCode >= 200 && res.statusCode < 300,
          status: res.statusCode,
          body: body
        });
      });
    });

    req.on('error', err => reject(err));
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Teams webhook request timeout (10s)'));
    });

    req.write(data);
    req.end();
  });
}

function markdownToTeamsHtml(markdown) {
  const source = String(markdown || '').replace(/\r\n/g, '\n');
  const lines = source.split('\n');
  const html = [];
  let inTable = false;

  const inline = value => String(value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>');

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { if (inTable) { html.push('</table>'); inTable = false; } continue; }
    if (/^\|?\s*:?-{3,}/.test(line)) continue;
    if (line.startsWith('|') && line.endsWith('|')) {
      if (!inTable) { html.push('<table border="1" cellpadding="4" cellspacing="0">'); inTable = true; }
      const cells = line.slice(1, -1).split('|').map(cell => cell.trim());
      const tag = html.some(item => item.includes('<th>')) ? 'td' : 'th';
      html.push('<tr>' + cells.map(cell => `<${tag}>${inline(cell)}</${tag}>`).join('') + '</tr>');
    } else if (/^###\s+/.test(line)) html.push(`<h3>${inline(line.replace(/^###\s+/, ''))}</h3>`);
    else if (/^##\s+/.test(line)) html.push(`<h2>${inline(line.replace(/^##\s+/, ''))}</h2>`);
    else if (/^#\s+/.test(line)) html.push(`<h1>${inline(line.replace(/^#\s+/, ''))}</h1>`);
    else if (/^[-*]\s+/.test(line)) html.push(`<p>• ${inline(line.replace(/^[-*]\s+/, ''))}</p>`);
    else html.push(`<p>${inline(line)}</p>`);
  }
  if (inTable) html.push('</table>');
  return html.join('');
}

module.exports = {
  sendTeamsMessage,
  sendTeamsText,
  sendTeamsCard,
  buildPrDetectedCard,
  buildTestCard,
  buildErrorCard,
  notifyTeams
};
