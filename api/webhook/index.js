// api/webhook/index.js
// แก้ไข: เปลี่ยนจาก exact match เป็น prefix match
// รองรับ Staging/VN, Staging/api, staging, Staging ทุกรูปแบบ
const { notifyTeams } = require('../shared/teams-notifier');
const sp = require('../shared/sharepoint-client');
const ado = require('../shared/ado-client');
const diagnosticsService = require('../shared/build-diagnostics-service');
const crypto = require('crypto');
const deploymentEvents = require('../shared/ado-deployment-event-service');
const deploymentEventStore = require('../shared/ado-deployment-event-store');
const { enrichBuildPullRequest } = require('../shared/build-pr-lineage');
const { getBuildEnvironment } = require('../shared/build-environment');
const { isScriptPipeline } = require('../shared/script-pipeline-filter');

function escapeMarkdown(value) {
    return String(value == null ? '-' : value)
        .replace(/\|/g, '\\|')
        .replace(/`/g, '\\`')
        .replace(/\r?\n/g, ' ');
}

function credentialsMatch(actual, expected) {
    const actualBuffer = Buffer.from(String(actual || ''), 'utf8');
    const expectedBuffer = Buffer.from(String(expected || ''), 'utf8');
    return actualBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(actualBuffer, expectedBuffer);
}

module.exports = async function (context, req) {
    context.log('webhook: called');

    // --- Basic Auth guard ---
    const webhookUser = process.env.WEBHOOK_USERNAME;
    const webhookPass = process.env.WEBHOOK_PASSWORD;

    const customWebhookToken = req.headers['x-ado-webhook-token'] || '';
    const customTokenMatches = webhookPass && credentialsMatch(customWebhookToken, webhookPass);
    if (webhookUser && webhookPass && !customTokenMatches) {
        const authHeader = req.headers['authorization'] || '';
        const expected = 'Basic ' + Buffer.from(`${webhookUser}:${webhookPass}`).toString('base64');
        if (!credentialsMatch(authHeader, expected)) {
            context.log.warn('webhook: 401 - Basic Auth ไม่ถูกต้อง');
            context.res = { status: 401, body: 'Unauthorized' };
            return;
        }
    }

    // --- Parse payload ---
    const body = req.body || {};
    const eventType   = body.eventType || '';
    const resourceData = body.resource || {};

    if (eventType === 'build.complete' && process.env.ADO_DEPLOYMENT_EVENTS_ENABLED === 'true') {
        try {
            const normalizedBuild = deploymentEvents.normalizeBuildEvent(body);
            if (normalizedBuild) {
                try { await enrichBuildPullRequest(normalizedBuild, ado); }
                catch (error) { context.log.warn('webhook: build PR lineage unavailable:', error.message); }
                await deploymentEventStore.save(normalizedBuild);
                context.log(`webhook: build event saved eventId=${normalizedBuild.eventId}`);
            }
        } catch (error) {
            context.log.error('webhook: build event storage failed:', error.message);
            context.res = { status: 503, body: 'Build event storage unavailable' };
            return;
        }
    }

    if (deploymentEvents.isDeploymentEvent(eventType)) {
        if (process.env.ADO_DEPLOYMENT_EVENTS_ENABLED !== 'true') {
            context.log(`webhook: deployment event ${eventType} accepted but persistence is disabled`);
            context.res = { status: 200, body: 'OK (deployment event persistence disabled)' };
            return;
        }
        const normalized = deploymentEvents.normalizeDeploymentEvent(body);
        try {
            if (normalized && normalized.pullRequestId) {
                try {
                    const prResult = await ado.getPullRequest(normalized.pullRequestId);
                    if (prResult.ok && prResult.body) {
                        const pr = prResult.body;
                        normalized.pullRequestTitle = pr.title || normalized.pullRequestTitle;
                        normalized.pullRequestAuthor = (pr.createdBy || {}).displayName || normalized.pullRequestAuthor;
                        normalized.pullRequestUrl = pr.url || normalized.pullRequestUrl;
                        normalized.sourceBranch = pr.sourceRefName || normalized.sourceBranch;
                        normalized.targetBranch = pr.targetRefName || normalized.targetBranch;
                    }
                } catch (error) {
                    context.log.warn(`webhook: failed to enrich deployment PR #${normalized.pullRequestId}:`, error.message);
                }
            }
            await deploymentEventStore.save(normalized);
            context.log(`webhook: deployment event saved eventId=${normalized.eventId}`);
            if (String(normalized.result || '').toLowerCase() === 'failed' && String(normalized.environmentGroup || '').toLowerCase() === 'production' && process.env.TEAMS_WEBHOOK_URL && !isScriptPipeline(normalized.pipelineName, normalized.repositoryName)) {
                const alertKey = `teams:deployment-failed:${normalized.eventId}`;
                let sent = false;
                try {
                    const existing = await sp.getLogByEventKey(alertKey);
                    sent = !!(existing.ok && existing.body && Array.isArray(existing.body.value) && existing.body.value.length);
                } catch (error) { context.log.warn(`webhook: deployment alert duplicate check failed: ${error.message}`); }
                if (!sent) {
                    const message = `## 🚨 Production Deployment Failed\n\n| Field | Value |\n|---|---|\n| **Pipeline** | ${escapeMarkdown(normalized.pipelineName)} |\n| **Run** | ${escapeMarkdown(normalized.runName || normalized.runId)} |\n| **Stage** | ${escapeMarkdown(normalized.stageName)} |\n| **Repository** | ${escapeMarkdown(normalized.repositoryName)} |\n| **PR** | ${normalized.pullRequestId ? `[#${escapeMarkdown(normalized.pullRequestId)}](${normalized.pullRequestUrl || '#'})` : '-'} |\n| **Operator** | ${escapeMarkdown(normalized.requestedBy)} |\n\n🔗 [Open Deployment Monitor](${process.env.WEBSITE_HOSTNAME ? `https://${process.env.WEBSITE_HOSTNAME}/deployment.html` : '/deployment.html'})`;
                    try {
                        const result = await notifyTeams(process.env.TEAMS_WEBHOOK_URL, message);
                        if (result.ok) await sp.addLogItem(sp.buildLogFields({ prId: String(normalized.pullRequestId || 0), action: 'Deployment Failed Alert', user: normalized.requestedBy || 'System', repository: normalized.repositoryName, prTitle: normalized.pullRequestTitle || `Deployment failed: ${normalized.pipelineName}`, targetBranch: normalized.targetBranch, result: 'Alert Sent', reason: `Production deployment alert sent for event ${normalized.eventId}.`, source: 'Azure DevOps Deployment Webhook', eventKey: alertKey }));
                        else context.log.warn(`webhook: production deployment alert returned ${result.status}`);
                    } catch (error) { context.log.error(`webhook: production deployment alert failed: ${error.message}`); }
                }
            }
            context.res = { status: 200, body: 'OK (deployment event saved)' };
        } catch (error) {
            context.log.error('webhook: deployment event storage failed:', error.message);
            context.res = { status: 503, body: 'Deployment event storage unavailable' };
        }
        return;
    }

    if (eventType === 'build.complete') {
        const buildStatus = resourceData.status || '';
        const buildResult = resourceData.result || '';
        
        if (buildResult !== 'failed' && buildResult !== 'error') {
            context.log(`webhook: ignored build.complete - buildResult=${buildResult}`);
            context.res = { status: 200, body: 'OK (ignored non-failed build)' };
            return;
        }

        const triggerInfo = resourceData.triggerInfo || {};
        let prId = triggerInfo['pr.number'] || triggerInfo['MSTFS.PullRequestId'] || '';
        if (!prId && resourceData.sourceBranch) {
            const match = resourceData.sourceBranch.match(/refs\/pull\/(\d+)/);
            if (match) prId = match[1];
        }

        const buildId = resourceData.id || '';
        const buildNum = resourceData.buildNumber || '';
        const definitionName = (resourceData.definition || {}).name || '';
        const repo = (resourceData.repository || {}).name || '';
        const branch = resourceData.sourceBranch || '';
        const requestedBy = Array.isArray(resourceData.requests) && resourceData.requests[0] && resourceData.requests[0].requestedFor 
            ? resourceData.requests[0].requestedFor.displayName 
            : '';
        const buildUrl = (resourceData._links && resourceData._links.web && resourceData._links.web.href) || resourceData.url || '';
        const projectName = (resourceData.project || {}).name || '';
        const commit = resourceData.sourceVersion || '';
        const queueTime = resourceData.queueTime || '';
        const startTime = resourceData.startTime || '';
        const finishTime = resourceData.finishTime || '';
        const durationSeconds = queueTime && finishTime ? Math.max(0, (Date.parse(finishTime) - Date.parse(queueTime)) / 1000) : null;
        const duration = durationSeconds == null ? '' : `${Math.floor(durationSeconds / 60)}m ${Math.round(durationSeconds % 60)}s`;

        const buildEnvironment = getBuildEnvironment(definitionName);
        if (!buildEnvironment) {
            context.log(`webhook: ignored build.complete - unsupported build environment pipeline=${definitionName || '-'}`);
            context.res = { status: 200, body: 'OK (ignored unsupported build environment)' };
            return;
        }

        if (isScriptPipeline(definitionName, repo)) {
            context.log(`webhook: Teams build failure notification skipped for Scripts pipeline=${definitionName || '-'} repository=${repo || '-'}`);
            context.res = { status: 200, body: 'OK (Scripts build failure Teams notification skipped)' };
            return;
        }

        let prTitle = '';
        let prAuthor = '';
        let prUrl = '';
        if (prId) {
            try {
                const prResult = await ado.getPullRequest(prId);
                if (prResult.ok && prResult.body) {
                    const pr = prResult.body;
                    prTitle = pr.title || '';
                    prAuthor = (pr.createdBy || {}).displayName || '';
                    const cfg = ado.getConfig();
                    prUrl = `https://dev.azure.com/${encodeURIComponent(cfg.org)}/${encodeURIComponent(cfg.project)}/_git/${encodeURIComponent(repo || (pr.repository || {}).name)}/pullrequest/${prId}`;
                }
            } catch (e) {
                context.log.warn(`webhook: failed to fetch PR #${prId} details:`, e.message);
            }
        }

        let failMessage = '';
        let failedTaskName = '';
        let diagnosticsUnavailableReason = '';
        let diagnosticsUnavailableStatus = '';
        try {
            const diagnosticInfo = await diagnosticsService.collectBuildDiagnostics(ado, buildId, { concurrency: 3, project: projectName });
            if (diagnosticInfo.ok && diagnosticInfo.diagnostics) {
                const diag = diagnosticInfo.diagnostics;
                failedTaskName = diagnosticInfo.failedTask && diagnosticInfo.failedTask.name || '';
                const primaryFailure = diag.primaryFailure || {};
                const exactError = diag.exactError || primaryFailure.exactError || {};
                failMessage += `### 🔍 วิเคราะห์สาเหตุหลัก (Rule Engine)\n`;
                failMessage += `${diag.rootCauseSummary || diag.description || diag.title}\n\n`;
                failMessage += `#### ❌ จุดที่มีปัญหาจริง\n`;
                failMessage += `| Field | Value |\n|---|---|\n`;
                failMessage += `| Failed task | ${escapeMarkdown(failedTaskName || primaryFailure.taskName || '-')} |\n`;
                failMessage += `| Error code | \`${escapeMarkdown(diag.errorKey || exactError.code || 'GENERIC_ERROR')}\` |\n`;
                if (exactError.file) failMessage += `| File | \`${escapeMarkdown(exactError.file)}${exactError.line ? `:${escapeMarkdown(exactError.line)}` : ''}${exactError.column ? `:${escapeMarkdown(exactError.column)}` : ''}\` |\n`;
                if (exactError.command) failMessage += `| Command | \`${escapeMarkdown(exactError.command)}\` |\n`;
                if (exactError.message) failMessage += `| Actual error | \`${escapeMarkdown(exactError.message)}\` |\n`;
                failMessage += `\n`;
                failMessage += `| Field | Value |\n|---|---|\n`;
                failMessage += `| Root Cause Key | ${escapeMarkdown(diag.errorKey)} |\n`;
                failMessage += `| Analysis | ${escapeMarkdown(diag.status)} / ${escapeMarkdown(diag.confidence)} confidence |\n\n`;
                const evidence = Array.isArray(diag.evidence) ? diag.evidence : [];
                if (evidence.length) {
                    failMessage += `#### หลักฐานจาก Log (Sanitized Evidence)\n`;
                    for (const item of evidence.slice(0, 8)) {
                        failMessage += `- ${escapeMarkdown(item.taskName || failedTaskName)} line ${escapeMarkdown(item.lineNumber)}: \`${escapeMarkdown(item.text)}\`\n`;
                    }
                    failMessage += `\n`;
                }
                if (diag.snippet) {
                    const startLine = Number(diag.startLineNumber || 1);
                    failMessage += `#### 💻 Code / Log ที่เกิดปัญหา (เริ่มบรรทัด ${startLine})\n`;
                    const codeFence = String.fromCharCode(96).repeat(3);
                    failMessage += `${codeFence}text\n${String(diag.snippet).slice(0, 3500)}\n${codeFence}\n\n`;
                }
                failMessage += `#### 🛠️ แนวทางแก้ไข\n`;
                for (const sol of diag.solutions || []) {
                    failMessage += `* **${escapeMarkdown(sol.title)}**\n${escapeMarkdown(sol.details)}\n\n`;
                }
                failMessage += `💡 *หมายเหตุ: Log evidence ถูกปิดบัง credential ก่อนส่งเข้า Teams*\n\n`;
            } else {
                diagnosticsUnavailableReason = diagnosticInfo.reason || 'diagnostics_not_available';
                diagnosticsUnavailableStatus = diagnosticInfo.status || '';
            }
        } catch (e) {
            diagnosticsUnavailableReason = 'diagnostics_exception';
            context.log.warn('webhook diagnostics failed:', e.message);
        }

        let message = `## 🚨 Build Failed Detected\n\n`;
        message += `| Field | Value |\n`;
        message += `|---|---|\n`;
        message += `| **Pipeline** | ${definitionName || '-'} |\n`;
        message += `| **Build ID** | ${buildId || '-'} |\n`;
        message += `| **Build Number** | ${buildNum ? `[${buildNum}](${buildUrl})` : '-'} |\n`;
        message += `| **Repository** | ${repo || '-'} |\n`;
        message += `| **Branch** | \`${branch}\` |\n`;
        message += `| **Result** | ${buildResult || '-'} |\n`;
        message += `| **Duration** | ${duration || '-'} |\n`;
        message += `| **Commit** | \`${commit ? commit.substring(0, 12) : '-'}\` |\n`;
        if (prId) {
            message += `| **PR ID** | [#${prId}](${prUrl}) |\n`;
            if (prTitle) message += `| **PR Title** | ${prTitle} |\n`;
            if (prAuthor) message += `| **PR Author** | ${prAuthor} |\n`;
        }
        if (requestedBy) {
            message += `| **Triggered by** | ${requestedBy} |\n`;
        }

        const myAppUrl = process.env.WEBSITE_HOSTNAME ? `https://${process.env.WEBSITE_HOSTNAME}` : '';
        const diagWebUrl = myAppUrl ? `${myAppUrl}/build-diagnostics.html?buildId=${buildId}` : '';
        if (diagWebUrl) {
            message += `\n🔗 **[เปิดดูหน้าวิเคราะห์บน Dashboard](${diagWebUrl})**\n\n`;
        }

        if (failMessage) {
            message += `${failMessage}`;
        } else {
            const cfg = ado.getConfig();
            const logsUrl = cfg && cfg.org && cfg.project && buildId
                ? `https://dev.azure.com/${encodeURIComponent(cfg.org)}/${encodeURIComponent(cfg.project)}/_build/results?buildId=${encodeURIComponent(String(buildId))}&view=logs`
                : '';
            message += `\n### 🔍 วิเคราะห์สาเหตุหลัก\n`;
            message += `ยังไม่สามารถดึง Build Log เพื่อระบุ code/error ที่มีปัญหาได้ในรอบนี้\n\n`;
            message += `| Field | Value |\n|---|---|\n`;
            const diagnosticStatus = diagnosticsUnavailableStatus ? `, HTTP ${diagnosticsUnavailableStatus}` : '';
            message += `| Analysis status | \`${escapeMarkdown(diagnosticsUnavailableReason || 'not_available')}${diagnosticStatus}\` |\n`;
            message += `| Failed task | ยังไม่พบ task ที่มี log ให้ตรวจสอบ |\n\n`;
            if (logsUrl) message += `🔗 **[เปิด Build Logs เพื่อตรวจสอบ code/error](${logsUrl})**\n\n`;
            message += `💡 *ระบบจะไม่แสดง code เดาเอง หาก Azure DevOps ไม่ส่ง timeline/log ของ task ที่ล้มเหลว*\n\n`;
        }

        // --- Send to Teams ---
        const teamsWebhookUrl = process.env.TEAMS_BUILD_FAILURE_WEBHOOK_URL || process.env.TEAMS_WEBHOOK_URL;
        if (!teamsWebhookUrl) {
            context.log.warn('webhook: TEAMS_WEBHOOK_URL ไม่ได้ตั้งค่า — ข้ามการแจ้งเตือน Build Fail');
        } else {
            const eventKey = `teams:build-failed:${buildId}`;
            let alreadySent = false;
            try {
                const existing = await sp.getLogByEventKey(eventKey);
                if (existing.ok && existing.body && Array.isArray(existing.body.value) && existing.body.value.length > 0) {
                    alreadySent = true;
                }
            } catch (e) {
                context.log.warn(`webhook: failed to check duplicate for ${eventKey}:`, e.message);
            }

            if (alreadySent) {
                context.log(`webhook: Teams build failure notification for buildId=${buildId} already sent previously.`);
            } else {
                try {
                    const teamsResult = await notifyTeams(teamsWebhookUrl, message);
                    if (!teamsResult.ok) {
                        context.log.error(`webhook: Teams build failure notification status error ${teamsResult.status}: ${teamsResult.body}`);
                    } else {
                        context.log('webhook: Teams build failure notification ส่งสำเร็จ');
                        // บันทึก Log ลง SharePoint เพื่อระบุว่าส่งแจ้งเตือนแล้ว
                        try {
                            await sp.addLogItem(sp.buildLogFields({
                                prId: String(prId || 0),
                                action: 'Build Failed Alert',
                                user: requestedBy || 'System',
                                repository: repo,
                                prTitle: prTitle || `Build Failed Alert: ${definitionName} - ${buildNum}`,
                                targetBranch: branch,
                                result: `Alert Sent`,
                                reason: `Auto Teams notification sent for build ${buildId} from webhook.`,
                                source: 'Azure DevOps Webhook',
                                eventKey: eventKey
                            }));
                        } catch (spErr) {
                            context.log.warn('webhook: failed to log Teams notification to SharePoint:', spErr.message);
                        }
                    }
                } catch (err) {
                    context.log.error('webhook: Teams build failure notification ล้มเหลว:', err.message);
                }
            }
        }

        // --- Log to SharePoint ---
        try {
            await sp.addLogItem(sp.buildLogFields({
                prId: String(prId || 0),
                action: 'Build Failed',
                user: requestedBy || 'System',
                repository: repo,
                prTitle: prTitle || `Build Failed: ${definitionName} - ${buildNum}`,
                targetBranch: branch,
                result: `Build Failed (${buildResult})`,
                reason: `Pipeline ${definitionName} run ${buildNum} failed.`,
                source: 'Azure DevOps Webhook'
            }));
            context.log(`webhook: SharePoint build failed log recorded successfully`);
        } catch (err) {
            context.log.warn('webhook: SharePoint build failed log failed:', err.message);
        }

        context.res = { status: 200, body: 'OK (Build failure processed)' };
        return;
    }

    // ดึงข้อมูล PR จาก payload
    const pr           = resourceData.pullRequest || resourceData || {};
    const targetRef    = pr.targetRefName || resourceData.targetRefName || '';
    const sourceRef    = pr.sourceRefName || resourceData.sourceRefName || '';
    const prId         = pr.pullRequestId  || resourceData.pullRequestId  || '';
    const prTitle      = pr.title          || resourceData.title          || '(ไม่มีชื่อ)';
    const repoName     = (pr.repository    || {}).name || '';
    const createdBy    = (pr.createdBy     || {}).displayName || '';

    context.log(`webhook: eventType=${eventType}, PR#${prId}, target=${targetRef}`);

    // --- แก้ไขตรงนี้ ---
    // เดิม: เช็ค STAGING_BRANCH_REF ด้วย exact match
    // ใหม่: เช็คด้วย prefix match (startsWith) case-insensitive
    const stagingPrefix = (
        process.env.STAGING_BRANCH_REF || 'refs/heads/staging'
    ).toLowerCase();

    const isTargetStaging = targetRef.toLowerCase().startsWith(stagingPrefix);
    // -------------------

    // เฉพาะ event ที่เกี่ยวกับ PR created / updated / reviewersvoted
    const isRelevantEvent = (
        eventType === 'git.pullrequest.created' ||
        eventType === 'git.pullrequest.updated' ||
        eventType === 'git.pullrequest.reviewersvoted'
    );

    if (!isRelevantEvent || !isTargetStaging) {
        context.log(`webhook: ignored — isRelevantEvent=${isRelevantEvent}, isTargetStaging=${isTargetStaging}`);
        context.res = { status: 200, body: 'OK (ignored)' };
        return;
    }

    // --- บันทึก Log ลง SharePoint ---
    try {
        let action = 'Webhook Received';
        let result = `Webhook event: ${eventType}`;
        let userEmail = createdBy || 'System';

        if (eventType === 'git.pullrequest.reviewersvoted') {
            const reviewer = resourceData.reviewer || {};
            userEmail = reviewer.uniqueName || reviewer.displayName || userEmail;
            const vote = Number(resourceData.vote);
            if (vote === 10) {
                action = 'External Approved';
                result = 'Approved in Azure DevOps';
            } else if (vote === -10) {
                action = 'External Rejected';
                result = 'Rejected in Azure DevOps';
            } else if (vote === -5) {
                action = 'External Waiting Author';
                result = 'Waiting for author in Azure DevOps';
            } else {
                action = 'Reviewers Voted';
                result = `Voted (vote value: ${vote})`;
            }

            // Check if there is already an approval/rejection log for this PR and user to prevent duplicates
            if (action === 'External Approved' || action === 'External Rejected') {
                try {
                    const history = await sp.getLogForPR(prId);
                    const existing = history.ok && history.body && Array.isArray(history.body.value)
                        ? history.body.value.map(item => item.fields || {})
                        : [];
                    const identity = String(userEmail || '').trim().toLowerCase();

                    const hasExisting = existing.some(log => {
                        const existingAction = String(log.Action || '').toLowerCase();
                        const existingUser = String(log.User || '').trim().toLowerCase();
                        const isSameUser = existingUser === identity;
                        if (!isSameUser) return false;

                        if (action === 'External Approved') {
                            return existingAction === 'auto approved' || existingAction === 'approved' || existingAction === 'external approved';
                        } else if (action === 'External Rejected') {
                            return existingAction === 'rejected' || existingAction === 'external rejected';
                        }
                        return false;
                    });

                    if (hasExisting) {
                        context.log(`webhook: Skip logging duplicate vote for PR #${prId} and reviewer ${userEmail}`);
                        context.res = { status: 200, body: 'OK (duplicate log skipped)' };
                        return;
                    }
                } catch (e) {
                    context.log.warn('webhook: Failed to query existing logs for duplicate check:', e.message);
                }
            }
        } else if (eventType === 'git.pullrequest.created') {
            action = 'PR Created';
            result = `New Pull Request created`;
        } else if (eventType === 'git.pullrequest.updated') {
            action = 'PR Updated';
            result = `Pull Request updated`;
        }

        await sp.addLogItem(sp.buildLogFields({
            prId:         String(prId),
            action:       action,
            user:         userEmail,
            repository:   repoName,
            prTitle:      prTitle,
            targetBranch: targetRef,
            result:       result,
            source:       'Azure DevOps Webhook'
        }));
        context.log(`webhook: SharePoint log recorded successfully for action=${action}`);
    } catch (err) {
        context.log.warn('webhook: SharePoint log failed:', err.message);
    }

    // PR lifecycle events are recorded for audit/history, but they are not
    // failure alerts.  Sending them to Teams creates noisy New/Updated pairs
    // for the same PR; Teams is reserved for the build/deployment failure
    // branches handled above.
    if (eventType.startsWith('git.pullrequest.')) {
        context.res = { status: 200, body: 'OK (PR event logged; Teams notification skipped)' };
        return;
    }

    // --- ส่งแจ้งเตือนเข้า Teams ---
    const teamsWebhookUrl = process.env.TEAMS_WEBHOOK_URL;
    if (!teamsWebhookUrl) {
        context.log.warn('webhook: TEAMS_WEBHOOK_URL ไม่ได้ตั้งค่า — ข้ามการแจ้งเตือน');
        context.res = { status: 200, body: 'OK (no Teams URL configured)' };
        return;
    }

    const actionLabel = eventType === 'git.pullrequest.created' ? 'New PR' : 'PR Updated';
    // ADO assigns a new notification id for every update to the same PR.  The
    // business rule for this channel is one alert per PR/target branch, so the
    // PR identity (rather than the delivery id) must be the idempotency key.
    const notificationKey = `teams:pr:${prId}:${targetRef.toLowerCase()}`;
    try {
        const existingNotification = await sp.getLogByEventKey(notificationKey);
        if (existingNotification.ok && existingNotification.body && Array.isArray(existingNotification.body.value) && existingNotification.body.value.length) {
            context.log(`webhook: skip duplicate Teams notification ${notificationKey}`);
            context.res = { status: 200, body: 'OK (duplicate Teams notification skipped)' };
            return;
        }
    } catch (err) {
        context.log.warn('webhook: PR notification duplicate check failed:', err.message);
    }
    const message =
        `## 🔔 ${actionLabel} Detected on Staging\n\n` +
        `| Field | Value |\n` +
        `|---|---|\n` +
        `| PR # | ${prId} |\n` +
        `| Title | ${prTitle} |\n` +
        `| Repo | ${repoName} |\n` +
        `| Source | \`${sourceRef}\` |\n` +
        `| Target | \`${targetRef}\` |\n` +
        `| Created by | ${createdBy} |`;

    try {
        await notifyTeams(teamsWebhookUrl, message);
        try {
            await sp.addLogItem(sp.buildLogFields({
                prId: String(prId), action: 'PR Teams Notification', user: createdBy,
                repository: repoName, prTitle, targetBranch: targetRef,
                result: 'Alert Sent', source: 'Azure DevOps Webhook', eventKey: notificationKey
            }));
        } catch (err) { context.log.warn('webhook: PR notification dedupe log failed:', err.message); }
        context.log('webhook: Teams notification ส่งสำเร็จ');
        context.res = { status: 200, body: 'OK' };
    } catch (err) {
        context.log.error('webhook: Teams notification ล้มเหลว:', err.message);
        // ตอบ 200 กลับ ADO เสมอ เพื่อไม่ให้ ADO retry loop
        context.res = { status: 200, body: `OK (Teams error: ${err.message})` };
    }
};
