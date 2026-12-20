const FETCH_TIMEOUT_MS = 10000;
const NOTIFICATION_ID_PREFIX = 'miteruyo-live-';
const AUTH_NOTIFICATION_ID = 'miteruyo-auth-expired';
const MIN_CHECK_INTERVAL_MINUTES = 1;
const MAX_CHECK_INTERVAL_MINUTES = 60;
const DEFAULT_CHECK_INTERVAL_MINUTES = 1;
const MIN_ROTATION_INTERVAL_MINUTES = 1;
const DEFAULT_ROTATION_INTERVAL_MINUTES = 5;

const twitchDomain = 'https://www.twitch.tv';

const clientId = 'lt060jwpltwp3weqdk53dx450aj99p';

// Twitchのシステムページ（チャンネルページではないパス）
const TWITCH_NON_CHANNEL_PATHS = [
  'directory', 'settings', 'p', 'downloads', 'turbo', 'wallet',
  'drops', 'inventory', 'search', 'jobs', 'prime', 'subscriptions',
  'following', 'friends', 'u', 'teams', 'moderator', 'videos',
  'clips', 'popout', 'embed', 'chat', 'broadcast'
];

function parseTwitchChannelUrl(url) {
  try {
    const urlObj = new URL(url);
    if (!['http:', 'https:'].includes(urlObj.protocol)) return null;
    if (!['twitch.tv', 'www.twitch.tv'].includes(urlObj.hostname)) return null;

    const pathParts = urlObj.pathname.split('/').filter(p => p);

    // パスがない場合はチャンネルページではない
    if (pathParts.length === 0) return null;

    const firstPath = pathParts[0].toLowerCase();

    // システムページの場合はチャンネルページではない
    if (TWITCH_NON_CHANNEL_PATHS.includes(firstPath)) return null;

    // チャンネル名として有効かチェック（英数字、アンダースコア、3-25文字）
    if (!/^[a-z0-9_]{3,25}$/i.test(firstPath)) return null;

    return firstPath;
  } catch {
    return null;
  }
}

function normalizeChannelName(name) {
  return typeof name === 'string' ? name.toLowerCase() : null;
}

function normalizeMultiTwitchChannelName(name) {
  if (typeof name !== 'string') return null;
  const trimmedName = name.trim();
  return /^[a-z0-9_]{3,25}$/i.test(trimmedName) ? trimmedName : null;
}

function isMatchingChannelTabUrl(tabUrl, targetURL) {
  if (!tabUrl || !tabUrl.startsWith('http')) {
    return false;
  }

  const tabChannelName = parseTwitchChannelUrl(tabUrl);
  const targetChannelName = parseTwitchChannelUrl(targetURL);
  if (tabChannelName && targetChannelName) {
    return tabChannelName === targetChannelName;
  }

  try {
    // 既存のタブのURLからクエリパラメータを除去
    const tabURLWithoutQuery = new URL(tabUrl);
    tabURLWithoutQuery.search = '';
    return tabURLWithoutQuery.toString() === targetURL;
  } catch {
    return false;
  }
}

// URLがTwitchのチャンネルページかどうかをチェック
export function isTwitchChannelPage(url) {
  return parseTwitchChannelUrl(url) !== null;
}

// Service Workerの再起動に備えてアラームを確認・作成する関数
export async function ensureAlarmsExist() {
  console.log('ensureAlarmsExist called');

  // periodicalUpdate アラームの確認
  const existingAlarm = await chrome.alarms.get('periodicalUpdate');
  if (!existingAlarm) {
    const data = await chrome.storage.local.get(['checkInterval']);
    const interval = Math.min(MAX_CHECK_INTERVAL_MINUTES, Math.max(MIN_CHECK_INTERVAL_MINUTES, parseInt(data.checkInterval, 10) || DEFAULT_CHECK_INTERVAL_MINUTES));
    console.log('Creating periodicalUpdate alarm with interval:', interval);
    chrome.alarms.create('periodicalUpdate', { periodInMinutes: interval });
  } else {
    console.log('periodicalUpdate alarm already exists');
  }

  // tabRotationAlarm アラームの確認
  const tabRotationAlarm = await chrome.alarms.get('tabRotationAlarm');
  if (!tabRotationAlarm) {
    const data = await chrome.storage.local.get(['tabRotationInterval', 'isEnabledTabRotation']);
    // タブローテーションが有効な場合のみアラームを作成
    if (data.isEnabledTabRotation) {
      // 最小値を1分に制限、デフォルト値は5分
      const interval = Math.max(MIN_ROTATION_INTERVAL_MINUTES, parseInt(data.tabRotationInterval, 10) || DEFAULT_ROTATION_INTERVAL_MINUTES);
      console.log('Creating tabRotationAlarm with interval:', interval);
      chrome.alarms.create('tabRotationAlarm', { periodInMinutes: interval });
    }
  } else {
    console.log('tabRotationAlarm already exists');
  }
}

// Miteruyoの管理対象ウィンドウでタブを開く
export async function openInManagedWindow(channelName) {
  const normalizedChannelName = normalizeMultiTwitchChannelName(channelName);
  if (!normalizedChannelName) return;

  const url = twitchDomain + '/' + normalizedChannelName.toLowerCase();
  const data = await chrome.storage.local.get(['isOpenNewWindow', 'lastOpenWindowId']);

  if (data.isOpenNewWindow) {
    // 新しいウィンドウで開く設定の場合
    let windowId = data.lastOpenWindowId;

    // 既存のウィンドウが有効かチェック
    if (windowId) {
      const windowExists = await checkWindowExists(windowId);
      if (!windowExists) {
        windowId = null;
      }
    }

    if (windowId) {
      // 既存の管理対象ウィンドウに重複がなければタブを追加
      await openTabIfNotExists({ url }, windowId);
    } else {
      // 新しいウィンドウを作成して管理対象に登録
      const newWindow = await chrome.windows.create({ url });
      await chrome.storage.local.set({ lastOpenWindowId: newWindow.id });
    }
  } else {
    // 現在のウィンドウで開く
    const tab = await chrome.tabs.create({ url });
    // 開いたタブのウィンドウを管理対象に登録
    await chrome.storage.local.set({ lastOpenWindowId: tab.windowId });
  }
}

export async function checkTabRotate() {
  const isEnabledTabRotation = (await chrome.storage.local.get('isEnabledTabRotation')).isEnabledTabRotation;
  const targetWindowId = (await chrome.storage.local.get('lastOpenWindowId')).lastOpenWindowId;
  if (!isEnabledTabRotation) return;
  if (!targetWindowId) return;

  const enableTabMute = (await chrome.storage.local.get('isEnabledTabMute')).isEnabledTabMute;

  try {
    await chrome.windows.get(targetWindowId);
  } catch {
    console.log('Tab rotation: target window not found, clearing lastOpenWindowId');
    chrome.storage.local.set({ lastOpenWindowId: null });
    return;
  }

  // If the window exists, switch tabs
  const tabs = await chrome.tabs.query({ windowId: targetWindowId });

  // Only Twitch channel pages are managed by rotation.
  const twitchTabs = tabs.filter(tab => isTwitchChannelPage(tab.url));

  // Resolve duplicates before choosing the next tab. Prefer the active tab so
  // rotation never removes the tab the user is currently viewing.
  const survivingTabByChannel = new Map();
  const tabsToRemove = [];
  for (const tab of twitchTabs) {
    const channelName = parseTwitchChannelUrl(tab.url);
    const existingTab = survivingTabByChannel.get(channelName);
    if (!existingTab) {
      survivingTabByChannel.set(channelName, tab);
    } else if (tab.active && !existingTab.active) {
      tabsToRemove.push(existingTab.id);
      survivingTabByChannel.set(channelName, tab);
    } else {
      tabsToRemove.push(tab.id);
    }
  }
  if (tabsToRemove.length > 0) {
    await chrome.tabs.remove(tabsToRemove);
  }

  const survivingTabIds = new Set(
    [...survivingTabByChannel.values()].map(tab => tab.id)
  );
  const rotationTabs = twitchTabs.filter(tab => survivingTabIds.has(tab.id));

  // 動的ローテーション: Twitchタブ数に応じてアラーム間隔を再計算
  const { isDynamicRotation, tabRotationInterval } = await chrome.storage.local.get(['isDynamicRotation', 'tabRotationInterval']);
  if (isDynamicRotation) {
    const baseInterval = parseInt(tabRotationInterval, 10) || DEFAULT_ROTATION_INTERVAL_MINUTES;
    const rotationTabCount = Math.max(1, rotationTabs.length);
    const newInterval = Math.max(MIN_ROTATION_INTERVAL_MINUTES, Math.round(baseInterval / rotationTabCount));
    const currentAlarm = await chrome.alarms.get('tabRotationAlarm');
    if (currentAlarm && currentAlarm.periodInMinutes !== newInterval) {
      await chrome.alarms.clear('tabRotationAlarm');
      await chrome.alarms.create('tabRotationAlarm', { periodInMinutes: newInterval });
      console.log('Dynamic rotation: adjusted interval to', newInterval, 'min for', rotationTabs.length, 'Twitch tabs');
    }
  }

  if (rotationTabs.length <= 1) return;

  const currentTabIndex = rotationTabs.findIndex((tab) => tab.active);
  if (currentTabIndex >= 0) {
    const nextTabIndex = (currentTabIndex + 1) % rotationTabs.length;
    await chrome.tabs.update(rotationTabs[currentTabIndex].id, { muted: enableTabMute });
    await chrome.tabs.update(rotationTabs[nextTabIndex].id, { active: true, muted: false });
  }
}

// Migrate old nested token format { oauth_token: "token" } (object) to flat string "token"
export function migrateOAuthToken(token) {
  if (token && typeof token === 'object' && token.oauth_token) {
    return token.oauth_token;
  }
  return token;
}

function normalizeStoredChannels(channels) {
  return Array.isArray(channels) ? channels : [];
}

function shouldNotifyChannel(channel, isEnabledNotifications) {
  if (!channel) return false;
  const setting = channel.notificationSetting || 'global';
  return setting === 'on' || (setting !== 'off' && Boolean(isEnabledNotifications));
}

function normalizeCategoryList(categories) {
  if (!Array.isArray(categories)) return [];

  return categories
    .map(item =>
      typeof item === 'string' ? { id: null, name: item } : item
    )
    .filter(item =>
      item &&
      typeof item === 'object' &&
      typeof item.name === 'string' &&
      item.name.trim() !== ''
    );
}

function normalizeCategoryName(name) {
  return typeof name === 'string' ? name.toLowerCase() : null;
}

export async function validateToken(token) {
  try {
    const response = await fetch('https://id.twitch.tv/oauth2/validate', {
      headers: { 'Authorization': 'OAuth ' + token }
    });
    return response.ok;
  } catch {
    return false;
  }
}

// MV3のバッジ状態はブラウザの完全な再起動をまたいで保持されないため、
// 起動時に isAuthExpired を読み直してバッジを復元する（Issue #147）
export async function restoreAuthExpiredBadge() {
  const data = await chrome.storage.local.get('isAuthExpired');
  if (data.isAuthExpired === true) {
    chrome.action.setBadgeText({ text: '!' });
    chrome.action.setBadgeBackgroundColor({ color: '#dc3545' });
  }
}

export async function checkStreams({ automatic = false } = {}) {
  console.log('checkStreams started at:', new Date().toISOString());

  try {
    const data = await chrome.storage.local.get([
      'isEnabled', 'isEnabledNotifications', 'isOpenMultiTwitch', 'channels',
      'oauth_token', 'isAuthExpired', 'isEnabledMaxTabs', 'maxTabCount', 'isEnabledAutoClose',
    ]);
    console.log('checkStreams data:', {
      isEnabled: data.isEnabled,
      isEnabledNotifications: data.isEnabledNotifications,
      channelsCount: Array.isArray(data.channels) ? data.channels.length : 0,
      hasToken: !!data.oauth_token
    });

    const channels = normalizeStoredChannels(data.channels);
    const hasNotifications = channels.some(channel => shouldNotifyChannel(channel, data.isEnabledNotifications));
    if (!data.isEnabled && !data.isEnabledNotifications && !hasNotifications) {
      console.log('checkStreams: both extension and notifications are disabled');
      return;
    }

    let oauth_token = migrateOAuthToken(data.oauth_token);

    if (!oauth_token || typeof oauth_token !== 'string') {
      console.log('checkStreams: no oauth_token');
      return;
    }

    // Persist migrated token if format changed
    if (data.oauth_token !== oauth_token) {
      await chrome.storage.local.set({ oauth_token });
    }

    if (channels.length === 0) {
      console.log('checkStreams: no channels');
      return;
    }

    // Skip only automatic checks whose sole purpose is opening ordinary tabs.
    // Notifications, auto-close and priority replacement still need fresh status.
    if (automatic && data.isEnabled && data.isEnabledMaxTabs &&
        !data.isOpenMultiTwitch && !data.isEnabledAutoClose && !hasNotifications &&
        !channels.some(channel => channel?.isPriority && channel.onLiveOpen)) {
      const currentTabCount = await countTwitchChannelTabs();
      if (currentTabCount >= (data.maxTabCount || 5)) {
        console.log('checkStreams: tab limit reached, skipping automatic status checks');
        return;
      }
    }

    // 並列でチャンネルをチェック（30秒制限対策）
    console.log(`checkStreams: checking ${channels.length} channels in parallel`);
    const updatedChannels = await Promise.all(
      channels.map(channel =>
        checkStream(channel, oauth_token)
          .catch(error => {
            const channelName = channel?.name || '(unknown channel)';
            console.error(`Error checking channel ${channelName}:`, error);
            // エラー時は既存のチャンネル情報を返す（statusをerrorに設定）
            return { ...channel, status: 'error' };
          })
      )
    );

    // 新しい配信セッションでは「今回の配信だけ」の抑止状態をリセットする。
    // streamId も比較することで、短いオフラインをポーリングが見逃した場合にも対応する。
    let openTabsForMigration;
    for (let i = 0; i < updatedChannels.length; i++) {
      const newStatus = updatedChannels[i];
      const oldStatus = channels[i];
      const isMissingStreamId = newStatus?.onLive && !oldStatus?.streamId && newStatus.streamId;
      let shouldResetMissingStreamId = false;
      if (isMissingStreamId) {
        openTabsForMigration ??= await chrome.tabs.query({});
        const targetURL = channelURL(newStatus);
        shouldResetMissingStreamId = !targetURL ||
          !openTabsForMigration.some(tab => isMatchingChannelTabUrl(tab.url, targetURL));
      }
      const startedNewStream = newStatus?.onLive && (
        !oldStatus?.onLive ||
        shouldResetMissingStreamId ||
        (oldStatus.streamId && newStatus.streamId && oldStatus.streamId !== newStatus.streamId)
      );
      if (startedNewStream) {
        newStatus.hasBeenOpened = false;
        newStatus.snoozed = false;
      }
    }

    // 認証エラー（401）を検知したチャンネルがあるかチェック（Issue #147）
    // checkStream() が設定する一時フィールド authError を見る。lastError は表示用の文字列で
    // フォーマットが変わりうるうえ成功時にクリアされないため、検知シグナルとしては使わない
    const hasAuthError = updatedChannels.some(channel => channel && channel.authError === true);

    // authError は保存対象のチャンネルスキーマに含めない一時シグナルなので検知したら直ちに
    // 取り除く。updatedChannels はこの後、通知判定・activeChannels・channelQueuedStreams()
    // 経由の書き戻し（tabを開いた場合に channels を再保存する）など複数の経路で参照される
    // ため、ここで一箇所だけ取り除けば経路に関わらず漏れなく保存対象から除外できる
    // （残したままだと成功時の { ...channel } スプレッドで次回以降のポーリングに引き継がれ、
    // 一度401になると二度と検知が解除されなくなる）
    for (const channel of updatedChannels) {
      if (channel) delete channel.authError;
    }

    // 既知の制限（Issue #147）: ポーリング中（最大10秒×チャンネル数、並列）にポップアップ側で
    // 再ログインが完了すると、この結果は古いトークンに基づいたまま isAuthExpired を上書きし、
    // バッジ・通知が一時的に再表示されることがある。次のポーリング（最短1分間隔）で新しい
    // トークンの結果に基づき自動的に解消されるため、影響は一時的。厳密に防ぐには
    // ポップアップとService Worker間の同期機構が必要になり、この既知の限定的な事象に対して
    // 見合わないため対応していない

    // 一括でストレージに保存（個別保存より効率的）
    await chrome.storage.local.set({ channels: updatedChannels, isAuthExpired: hasAuthError });
    console.log('checkStreams: channels saved');

    // 認証切れの検知に応じてバッジ・通知を更新（Issue #147）
    // ライブ通知のON/OFF設定とは独立したエラーシグナルのため、isEnabledNotifications に関わらず常時発火
    const wasAuthExpired = data.isAuthExpired === true;
    if (hasAuthError && !wasAuthExpired) {
      chrome.action.setBadgeText({ text: '!' });
      chrome.action.setBadgeBackgroundColor({ color: '#dc3545' });
      showAuthExpiredNotification();
    } else if (!hasAuthError && wasAuthExpired) {
      chrome.action.setBadgeText({ text: '' });
      chrome.notifications.clear(AUTH_NOTIFICATION_ID);
    }

    // 通知の判定
    const isEnabledNotifications = data.isEnabledNotifications;
    for (let i = 0; i < updatedChannels.length; i++) {
      const newStatus = updatedChannels[i];
      const oldStatus = channels[i]; // channels は更新前のリスト

      if (!newStatus) {
        continue;
      }

      console.log(`Notification check for ${newStatus.name}:`, {
        newLive: newStatus.onLive,
        oldLive: oldStatus?.onLive,
        notifySetting: newStatus.notificationSetting || 'global'
      });

      // オフライン -> オンライン への移行を検知
      if (newStatus.onLive && (!oldStatus || !oldStatus.onLive)) {
        // 通知設定の確認
        if (shouldNotifyChannel(newStatus, isEnabledNotifications)) {
          console.log(`Triggering notification for ${newStatus.name}`);
          showNotification(newStatus);
        } else {
          console.log(`Notification skipped for ${newStatus.name} based on settings`);
        }
      }
    }

    // null/undefined チャンネルは後続のタブ操作対象から除外
    const activeChannels = updatedChannels.filter(channel => channel);

    const isOpenMultiTwitch = data.isOpenMultiTwitch;
    if (data.isEnabled) {
      if (isOpenMultiTwitch) {
        await channelQueuedStreamsInMultiTwitch();
      } else {
        // 優先チャンネルのためにスロットを確保
        await displaceNonPriorityTabs(activeChannels);
        await channelQueuedStreams(activeChannels);
      }
    } else {
      console.log('checkStreams: Auto-open skipped as isEnabled is false');
    }

    // オフラインまたはフィルター条件外のチャンネルのタブを自動で閉じる
    const enableAutoClose = (await chrome.storage.local.get('isEnabledAutoClose')).isEnabledAutoClose;
    if (enableAutoClose) {
      await closeUnwantedTabs(activeChannels);
    }

    console.log('checkStreams completed at:', new Date().toISOString());
  } catch (error) {
    console.error('checkStreams error:', error);
  }
}

// オフラインまたはフィルター条件を満たさなくなったチャンネルのタブを閉じる
async function closeUnwantedTabs(updatedChannels) {
  const { lastOpenWindowId } = await chrome.storage.local.get('lastOpenWindowId');

  // 管理対象ウィンドウが設定されている場合はそのウィンドウ内のタブのみ対象
  // ウィンドウIDがない場合は全タブを対象
  const queryOptions = lastOpenWindowId ? { windowId: lastOpenWindowId } : {};
  let tabs;
  try {
    tabs = await chrome.tabs.query(queryOptions);
  } catch {
    // 管理対象ウィンドウが存在しない場合はスキップ
    return;
  }

  for (const tab of tabs) {
    if (!tab.url) continue;
    const channelName = parseTwitchChannelUrl(tab.url);
    if (!channelName) continue;

    const channel = updatedChannels.find(c => normalizeChannelName(c?.name) === channelName);
    if (!channel) continue;
    // A failed poll preserves cached fields for display, not for closing tabs.
    if (channel.status !== 'online' && channel.status !== 'offline') continue;

    // オフラインのチャンネルは閉じる
    if (!channel.onLive) {
      chrome.tabs.remove(tab.id).catch(() => { });
      continue;
    }

    // オンラインだがフィルター条件を満たさないチャンネルも閉じる
    // （カテゴリがブロックリストに追加された、ブランドコンテンツに変更された等）
    try {
      if (!(await shouldOpenChannel(channel, { forAutoClose: true }))) {
        console.log('Closing tab - channel no longer meets filter criteria:', channel.name, channel.game_name);
        chrome.tabs.remove(tab.id).catch(() => { });
      }
    } catch (error) {
      console.error('Error checking shouldOpenChannel for', channel.name, error);
    }
  }
}

// 優先チャンネルのために非優先タブを閉じる
export async function displaceNonPriorityTabs(channels) {
  const { isEnabledMaxTabs, maxTabCount, lastOpenWindowId } = await chrome.storage.local.get(['isEnabledMaxTabs', 'maxTabCount', 'lastOpenWindowId']);
  if (!isEnabledMaxTabs) return;

  const max = maxTabCount || 5;
  const queryOptions = lastOpenWindowId ? { windowId: lastOpenWindowId } : {};
  let tabs;
  try {
    tabs = await chrome.tabs.query(queryOptions);
  } catch {
    return;
  }
  const twitchTabs = tabs.filter(t => t.url && isTwitchChannelPage(t.url));

  if (twitchTabs.length < max) return; // まだ空きあり

  // 開く必要がある優先チャンネル数を算出
  let priorityNeedSlots = 0;
  for (const ch of channels) {
    if (!ch) continue;
    if (!ch.isPriority) continue;
    if (!(await shouldOpenChannel(ch))) continue;
    const normalizedChannelName = normalizeChannelName(ch.name);
    if (!normalizedChannelName) continue;
    const hasTab = twitchTabs.some(t => {
      return parseTwitchChannelUrl(t.url) === normalizedChannelName;
    });
    if (!hasTab) priorityNeedSlots++;
  }
  if (priorityNeedSlots === 0) return;

  // 非優先タブを特定して必要数だけ閉じる
  const nonPriorityTabs = twitchTabs.filter(t => {
    const name = parseTwitchChannelUrl(t.url);
    if (!name) return false;
    const ch = channels.find(c => normalizeChannelName(c?.name) === name);
    return ch && !ch.isPriority;
  });

  const toClose = nonPriorityTabs.slice(0, priorityNeedSlots);
  for (const tab of toClose) {
    await chrome.tabs.remove(tab.id).catch(() => {});
  }
}

// デスクトップ通知を表示
export function showNotification(channel) {
  const notificationId = `${NOTIFICATION_ID_PREFIX}${channel.name}-${Date.now()}`;

  // Build notification message with title and category
  let message = '';

  // Add stream title if available
  if (channel.title) {
    message = channel.title;
    // Add category if available
    if (channel.game_name) {
      message += `\n【${channel.game_name}】`;
    }
  } else if (channel.game_name) {
    // Only category available
    message = `【${channel.game_name}】`;
  } else {
    // Fallback to default message
    message = chrome.i18n.getMessage('notificationTitle') || '配信開始！';
  }

  const options = {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icon.png'),
    title: chrome.i18n.getMessage('notificationBody', [channel.name]) || `${channel.name} が配信を開始しました！`,
    message: message,
    priority: 2,
    eventTime: Date.now(),
    requireInteraction: false
  };

  chrome.notifications.create(notificationId, options);
}

export async function channelQueuedStreamsInMultiTwitch() {
  const data = await chrome.storage.local.get(['channels', 'isEnabled']);
  if (!data.isEnabled) return;
  const channels = normalizeStoredChannels(data.channels);
  const liveChannels = channels.filter(c => c && c.onLive && c.onLiveOpen);
  if (liveChannels.length === 0) return;

  // MultiTwitch URLの作成
  const channelNames = liveChannels
    .map(c => normalizeMultiTwitchChannelName(c.name))
    .filter(Boolean)
    .join('/');
  if (!channelNames) return;
  const multiTwitchUrl = `https://multitwitch.tv/${channelNames}`;

  // すでに開いているウィンドウか新しいウィンドウで開く
  const windowId = (await chrome.storage.local.get('lastOpenWindowId')).lastOpenWindowId;
  await openTabIfNotExists({ url: multiTwitchUrl }, windowId);
}

// チャンネルを開くべきかどうかをチェック
// forAutoClose: trueの場合、自動オープン専用の条件（一時停止・スヌーズ・isAutoOpenOnce）は
// タブを閉じる判定では適用しない
export async function shouldOpenChannel(channel, { forAutoClose = false } = {}) {
  if (!channel.onLive) return false;
  if (!forAutoClose && !channel.onLiveOpen) return false;

  // スヌーズ中のチャンネルをスキップ（タブを閉じる判定では適用しない）
  if (!forAutoClose && channel.snoozed) {
    console.log('Skipping snoozed channel:', channel.name);
    return false;
  }

  // 一度開いたら再度開かないモード（タブを閉じる判定では適用しない）
  if (!forAutoClose) {
    const { isAutoOpenOnce } = await chrome.storage.local.get('isAutoOpenOnce');
    if (isAutoOpenOnce && channel.hasBeenOpened) {
      console.log('Skipping already opened channel (auto-open-once mode):', channel.name);
      return false;
    }
  }

  // プロモーション配信フィルター
  // New: Use per-channel brandedContentSetting ('open', 'block', 'global')
  const brandedSetting = channel.brandedContentSetting || 'global';
  let skipBranded;

  if (brandedSetting === 'open') {
    // Always allow branded content for this channel
    skipBranded = false;
  } else if (brandedSetting === 'block') {
    // Always block branded content for this channel
    skipBranded = true;
  } else {
    // Follow global setting
    skipBranded = (await chrome.storage.local.get('isSkipBrandedContent')).isSkipBrandedContent;
  }

  console.log('shouldOpenChannel check:', {
    channel: channel.name,
    brandedSetting,
    skipBranded,
    is_branded_content: channel.is_branded_content,
    typeof_branded: typeof channel.is_branded_content
  });
  if (skipBranded && channel.is_branded_content === true) {
    console.log('Skipping branded content:', channel.name);
    return false;
  }

  // カテゴリフィルター（game_idで比較、フォールバックとしてgame_nameで比較）
  // Priority: allowedOnlyCategoryList > blocked/allowed lists

  // Check for allowed-only categories (individual then global)
  const channelAllowedOnlyList = normalizeCategoryList(channel.allowedOnlyCategoryList);

  const storageData = await chrome.storage.local.get(['allowedOnlyCategoryList', 'blockedCategoryList', 'blockedCategoryNames']);
  const globalAllowedOnlyList = normalizeCategoryList(storageData.allowedOnlyCategoryList);

  // If allowed-only list is set (individual or global), ONLY open if category matches
  if (channelAllowedOnlyList.length > 0 || globalAllowedOnlyList.length > 0) {
    const activeAllowedOnlyList = channelAllowedOnlyList.length > 0 ? channelAllowedOnlyList : globalAllowedOnlyList;

    if (!channel.game_id && !channel.game_name) {
      // No category info - block by default when allowed-only is active
      console.log('Skipping - no category info with allowed-only filter active:', channel.name);
      return false;
    }

    const gameId = channel.game_id;
    const gameName = normalizeCategoryName(channel.game_name);

    const isInAllowedOnly = activeAllowedOnlyList.some(cat =>
      (gameId && cat.id && cat.id === gameId) ||
      (gameName && cat.name && cat.name.toLowerCase() === gameName)
    );

    if (!isInAllowedOnly) {
      console.log('Skipping - not in allowed-only list:', channel.name, channel.game_name, channel.game_id);
      return false;
    }

    console.log('Opening - matches allowed-only list:', channel.name, channel.game_name, channel.game_id);
    return true;
  }

  // Original blocked/allowed logic (when no allowed-only list is set)
  let globalBlockedList = normalizeCategoryList(storageData.blockedCategoryList);

  // Migrate from old comma-separated format if needed
  if (globalBlockedList.length === 0 && storageData.blockedCategoryNames) {
    globalBlockedList = storageData.blockedCategoryNames
      .replace(/\\,/g, '__M_COMMA__')
      .split(',')
      .map(c => c.trim().replace(/__M_COMMA__/g, ','))
      .filter(c => c)
      .map(name => ({ id: null, name }));
  }

  const channelBlockedList = normalizeCategoryList(channel.blockedCategoryList);

  const allowedCategoryList = normalizeCategoryList(channel.allowedCategoryList || channel.allowedCategories);

  // Combine both global and channel-specific blocked categories
  const combinedBlockedList = [...globalBlockedList, ...channelBlockedList];

  if (combinedBlockedList.length > 0 && (channel.game_id || channel.game_name)) {
    const gameId = channel.game_id;
    const gameName = normalizeCategoryName(channel.game_name);

    // Check if this category is explicitly allowed for this channel (by id first, then name)
    const isAllowed = allowedCategoryList.some(cat =>
      (gameId && cat.id && cat.id === gameId) ||
      (gameName && cat.name && cat.name.toLowerCase() === gameName)
    );

    if (isAllowed) {
      console.log('Category allowed by per-channel override:', channel.name, channel.game_name, channel.game_id);
      // Skip blocking - this category is allowed
    } else {
      // Check if category is in blocked list (by id first, then name as fallback)
      const isBlocked = combinedBlockedList.some(blocked =>
        (gameId && blocked.id && blocked.id === gameId) ||
        (gameName && blocked.name && blocked.name.toLowerCase() === gameName)
      );

      if (isBlocked) {
        console.log('Skipping blocked category:', channel.name, channel.game_name, channel.game_id);
        return false;
      }
    }
  }

  return true;
}

// 現在開いている Twitch チャンネルタブ数をカウント
export async function countTwitchChannelTabs() {
  const tabs = await chrome.tabs.query({});
  return tabs.filter(tab => tab.url && isTwitchChannelPage(tab.url)).length;
}

export async function channelQueuedStreams(channelQueue) {
  const { isOpenNewWindow, isEnabledMaxTabs, maxTabCount } = await chrome.storage.local.get(['isOpenNewWindow', 'isEnabledMaxTabs', 'maxTabCount']);
  console.log('channelQueueStreams', { isOpenNewWindow, isEnabledMaxTabs, maxTabCount });
  let channelOpened = false;

  // 優先チャンネルを先に、非優先をシャッフルして後に処理
  // シャッフルにより非優先チャンネル間でタブスロットを公平に分配
  const safeChannelQueue = channelQueue.filter(c => c);
  const priorityChannels = safeChannelQueue.filter(c => c.isPriority);
  const nonPriorityChannels = safeChannelQueue.filter(c => !c.isPriority);
  shuffleArray(nonPriorityChannels);
  const orderedChannels = [...priorityChannels, ...nonPriorityChannels];
  const max = maxTabCount || 5;
  let currentTabCount = isEnabledMaxTabs ? await countTwitchChannelTabs() : 0;

  if (isOpenNewWindow) {
    // ループ内で更新するためにletで宣言
    let currentWindowId = (await chrome.storage.local.get('lastOpenWindowId')).lastOpenWindowId;

    for (const channel of orderedChannels) {
      if (isEnabledMaxTabs) {
        if (currentTabCount >= max) break;
      }
      const targetURL = channelURL(channel);
      if (!targetURL) continue;
      if (await shouldOpenChannel(channel)) {
        console.log('channelQueueStreams', { currentWindowId });

        // 現在のウィンドウIDが有効かチェック
        const windowExists = currentWindowId && await checkWindowExists(currentWindowId);

        if (windowExists) {
          // 既存のウィンドウにタブを追加
          const wasOpened = await openTabIfNotExists(channel, currentWindowId);
          if (wasOpened) {
            channel.hasBeenOpened = true;
            channelOpened = true;
            currentTabCount++;
          }
        } else {
          // 新しいウィンドウを作成する必要がある
          const tabs = await chrome.tabs.query({});
          const matchingTabs = tabs.filter(tab => isMatchingChannelTabUrl(tab.url, targetURL));

          if (matchingTabs.length === 0) {
            console.log('openNewWindow', { targetURL, matchingTabs: matchingTabs.length });
            const newWindow = await chrome.windows.create({ url: targetURL });
            // 新しいウィンドウIDを保存し、ループ内で再利用
            currentWindowId = newWindow.id;
            await chrome.storage.local.set({ lastOpenWindowId: currentWindowId });
            console.log('New window created, ID:', currentWindowId);
            channel.hasBeenOpened = true;
            channelOpened = true;
            currentTabCount++;
          }
        }
      }
    }
  } else {
    for (const channel of orderedChannels) {
      if (isEnabledMaxTabs) {
        if (currentTabCount >= max) break;
      }
      if (!channelURL(channel)) continue;
      if (await shouldOpenChannel(channel)) {
        const wasOpened = await openTabIfNotExists(channel);
        if (wasOpened) {
          channel.hasBeenOpened = true;
          channelOpened = true;
          currentTabCount++;
        }
      }
    }
  }

  // hasBeenOpened フラグが更新された場合のみ保存（元の順序で保存）
  if (channelOpened) {
    await chrome.storage.local.set({ channels: channelQueue });
  }
}

export async function checkOfflineWithTab(tabId) {
  // タブのURLを取得する
  const tabUrl = (await getTabUrl(tabId));

  console.log('check offline', tabUrl);

  // チャンネルページ以外（directory、settingsなど）は閉じない
  if (!isTwitchChannelPage(tabUrl)) {
    console.log('tab is not a channel page', tabUrl);
    return false;
  }

  // URLからチャンネル名を抽出
  const channelName = parseTwitchChannelUrl(tabUrl);
  console.log('channelName', channelName);

  const accessToken = migrateOAuthToken((await chrome.storage.local.get('oauth_token')).oauth_token);

  if (!accessToken || typeof accessToken !== 'string') {
    return;
  }

  const userId = await getUserId(clientId, accessToken, channelName);
  if (!userId) return false;
  const requestUrl = `https://api.twitch.tv/helix/streams?user_id=${userId}`;
  const response = await fetchWithRetry(requestUrl, {
    headers: {
      'Client-ID': clientId,
      'Authorization': `Bearer ${accessToken}`
    }
  });

  if (!response.ok) {
    return false;
  }

  let data;
  try {
    data = await response.json();
  } catch {
    return false;
  }

  if (!Array.isArray(data?.data)) return false;

  if (data.data.length > 0) {
    // online
    return false;
  } else {
    // offline
    return true;
  }
}

// Return the normalized channel name only after positive live proof for an
// unregistered Twitch channel; unknown IDs, offline results, and API failures return false.
export async function checkLiveUnregisteredWithTab(tabId, expectedWindowId) {
  const initialTab = await chrome.tabs.get(tabId);
  const tabUrl = initialTab?.url;
  if (!isTwitchChannelPage(tabUrl)) return false;
  if (expectedWindowId !== undefined
    && (initialTab.windowId !== expectedWindowId || initialTab.active !== true)) return false;

  const channelName = parseTwitchChannelUrl(tabUrl);
  const { channels, oauth_token: storedToken } = await chrome.storage.local.get(['channels', 'oauth_token']);
  if (!Array.isArray(channels) || channels.some(channel =>
    typeof channel?.name !== 'string' || !/^[a-z0-9_]{3,25}$/i.test(channel.name)
  )) return false;

  const normalizedName = normalizeChannelName(channelName);
  if (channels.some(channel => normalizeChannelName(channel?.name) === normalizedName)) return false;

  const accessToken = migrateOAuthToken(storedToken);
  if (!accessToken || typeof accessToken !== 'string') return false;

  try {
    const userId = await getUserId(clientId, accessToken, channelName);
    if (!userId) return false;

    const response = await fetchWithRetry(`https://api.twitch.tv/helix/streams?user_id=${userId}`, {
      headers: {
        'Client-ID': clientId,
        'Authorization': `Bearer ${accessToken}`,
      },
    });
    if (!response.ok) return false;

    const data = await response.json();
    const positivelyConfirmedLive = Array.isArray(data?.data) && data.data.some(stream =>
      typeof stream?.id === 'string'
      && stream.id.length > 0
      && stream.user_id === userId
    );
    if (!positivelyConfirmedLive) return false;

    // Re-read the registry after the API calls; do not close a channel added
    // while stream status was being checked.
    const currentRegistry = await chrome.storage.local.get(['channels']);
    const currentChannels = currentRegistry?.channels;
    if (!Array.isArray(currentChannels) || currentChannels.some(channel =>
      typeof channel?.name !== 'string' || !/^[a-z0-9_]{3,25}$/i.test(channel.name)
    )) return false;
    if (currentChannels.some(channel => normalizeChannelName(channel.name) === normalizedName)) return false;

    // This is deliberately the last async check: Helix and storage reads can
    // take long enough for a user to navigate or switch tabs/windows.
    const currentTab = await chrome.tabs.get(tabId);
    return isTwitchChannelPage(currentTab?.url)
      && normalizeChannelName(parseTwitchChannelUrl(currentTab.url)) === normalizedName
      && (expectedWindowId === undefined
        || (currentTab.windowId === expectedWindowId && currentTab.active === true))
      ? normalizedName : false;
  } catch (error) {
    console.error('Error checking unregistered channel stream:', error);
    return false;
  }
}

export async function isActiveManagedTwitchChannel(tabId, expectedWindowId, expectedChannelName) {
  const tab = await chrome.tabs.get(tabId);
  return isTwitchChannelPage(tab?.url)
    && normalizeChannelName(parseTwitchChannelUrl(tab.url)) === normalizeChannelName(expectedChannelName)
    && tab.windowId === expectedWindowId
    && tab.active === true;
}

// tab Rotation の設定が変更されたときにアラームを更新
export async function onStorageChangedForTabRotation(changes, area) {
  if (area === 'local' && (changes.isEnabledTabRotation || changes.tabRotationInterval || changes.isDynamicRotation)) {
    // 設定変更時はアラームを再設定（ensureAlarmsExistに処理を統合）
    const tabRotationAlarm = await chrome.alarms.get('tabRotationAlarm');
    if (tabRotationAlarm) {
      await chrome.alarms.clear('tabRotationAlarm');
    }
    const data = await chrome.storage.local.get(['tabRotationInterval', 'isEnabledTabRotation']);
    if (data.isEnabledTabRotation) {
      const interval = Math.max(MIN_ROTATION_INTERVAL_MINUTES, parseInt(data.tabRotationInterval, 10) || DEFAULT_ROTATION_INTERVAL_MINUTES);
      console.log('Tab rotation settings changed, creating alarm with interval:', interval);
      chrome.alarms.create('tabRotationAlarm', { periodInMinutes: interval });
    } else {
      console.log('Tab rotation disabled, alarm cleared');
    }
  }
}

// Check interval の設定が変更されたときにアラームを更新
export async function onStorageChangedForCheckInterval(changes, area) {
  if (area === 'local' && changes.checkInterval) {
    const periodicalUpdate = await chrome.alarms.get('periodicalUpdate');
    if (periodicalUpdate) {
      await chrome.alarms.clear('periodicalUpdate');
    }
    const interval = Math.min(MAX_CHECK_INTERVAL_MINUTES, Math.max(MIN_CHECK_INTERVAL_MINUTES, parseInt(changes.checkInterval.newValue, 10) || DEFAULT_CHECK_INTERVAL_MINUTES));
    console.log('Check interval settings changed, creating alarm with interval:', interval);
    chrome.alarms.create('periodicalUpdate', { periodInMinutes: interval });
  }
}

// ウィンドウが閉じられたときに lastOpenWindowId をクリア
export async function onWindowRemoved(windowId) {
  const data = await chrome.storage.local.get('lastOpenWindowId');
  if (windowId === data.lastOpenWindowId) {
    console.log('Managed window closed, clearing lastOpenWindowId');
    await chrome.storage.local.set({ lastOpenWindowId: null });
  }
}

export async function onNotificationClicked(notificationId) {
  if (notificationId === AUTH_NOTIFICATION_ID) {
    chrome.notifications.clear(notificationId);
    return;
  }

  const channelName = parseNotificationChannelName(notificationId);
  if (!channelName) {
    return;
  }

  await openInManagedWindow(channelName);
  chrome.notifications.clear(notificationId);
}

// --- Internal (non-exported) helper functions ---

// 認証切れ通知を表示（Issue #147: トークン期限切れ検知）
function showAuthExpiredNotification() {
  const options = {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icon.png'),
    title: chrome.i18n.getMessage('authExpiredTitle') || 'Twitchの認証が切れました',
    message: chrome.i18n.getMessage('authExpiredBody') || 'ポップアップを開いて再度ログインしてください',
    priority: 2,
    eventTime: Date.now(),
    requireInteraction: false
  };

  chrome.notifications.create(AUTH_NOTIFICATION_ID, options);
}

// 通知IDからチャンネル名を抽出・バリデーション
// Format: miteruyo-live-{channelName}-{timestamp}
function parseNotificationChannelName(notificationId) {
  if (!notificationId || !notificationId.startsWith(NOTIFICATION_ID_PREFIX)) return null;
  const withoutPrefix = notificationId.slice(NOTIFICATION_ID_PREFIX.length);
  const lastDashIndex = withoutPrefix.lastIndexOf('-');
  if (lastDashIndex <= 0) return null;
  const channelName = withoutPrefix.substring(0, lastDashIndex);
  if (!/^[a-zA-Z0-9_]{1,25}$/.test(channelName)) return null;
  return channelName;
}

// Fisher-Yates シャッフル
function shuffleArray(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}

function channelURL(channel) {
  if (channel.url) return channel.url;
  const channelName = normalizeMultiTwitchChannelName(channel.name);
  if (!channelName) return null;
  return twitchDomain + '/' + channelName;
}

async function checkWindowExists(windowId) {
  try {
    await chrome.windows.get(windowId, { populate: false });
    return true;
  } catch {
    return false;
  }
}

async function openTabIfNotExists(channel, windowId = null) {
  const targetURL = channelURL(channel);
  if (!targetURL) return false;
  console.log('openTabIfNotExists', { targetURL, windowId });
  const tabs = await chrome.tabs.query({});
  const matchingTabs = tabs.filter(tab => isMatchingChannelTabUrl(tab.url, targetURL));

  if (matchingTabs.length === 0) {
    await chrome.tabs.create({ url: targetURL, windowId });
    return true;
  }
  return false;
}

function getUserId(clientId, accessToken, username) {
  const requestUrl = `https://api.twitch.tv/helix/users?login=${username}`;

  return fetchWithRetry(requestUrl, {
    headers: {
      'Client-ID': clientId,
      'Authorization': `Bearer ${accessToken}`
    }
  })
    .then((response) => {
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      return response.json();
    })
    .then((data) => {
      // console.log(data);
      if (data.data.length > 0) {
        return data.data[0].id;
      } else {
        throw new Error('User not found');
      }
    })
    .catch((error) => {
      console.error('Error fetching user ID:', error);
      console.error('username', username);
      return null;
    });
}

async function getTabUrl(tabId) {
  const tab = await chrome.tabs.get(tabId);
  return tab.url;
}

async function fetchWithRetry(url, options, maxRetries = 1) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const response = await fetch(url, options);

    if (response.status === 429) {
      const retryAfter = response.headers.get('Ratelimit-Reset');
      const waitMs = retryAfter
        ? Math.max(0, (parseInt(retryAfter, 10) * 1000) - Date.now())
        : (attempt + 1) * 2000;
      console.warn(`Rate limited, waiting ${waitMs}ms before retry (attempt ${attempt + 1})`);
      if (attempt < maxRetries) {
        await new Promise(resolve => setTimeout(resolve, Math.min(waitMs, FETCH_TIMEOUT_MS)));
        continue;
      }
    }

    return response;
  }
}

async function checkStream(channel, oauth_token) {
  if (!channel) return null;

  const channelName = normalizeMultiTwitchChannelName(channel.name);
  if (!channelName) {
    return {
      ...channel,
      onLive: false,
      status: 'error',
      lastError: 'Invalid channel name',
      lastChecked: Date.now()
    };
  }

  const url = `https://api.twitch.tv/helix/streams?user_login=${channelName}`;
  const options = {
    headers: {
      'Client-ID': clientId,
      'Authorization': 'Bearer ' + oauth_token,
    },
  };

  try {
    // タイムアウト付きfetch（10秒）
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    const response = await fetchWithRetry(url, {
      ...options,
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    if (!response.ok) {
      console.error(`checkStream: HTTP error ${response.status} for ${channelName}`);
      const result = { ...channel, status: 'error', lastError: `HTTP ${response.status}` };
      // 401はトークン期限切れの明示的シグナル（Issue #147）。checkStreams() が読み取った直後に
      // 保存前に取り除く一時フィールドのため、成功時の { ...channel } スプレッドで古い値が
      // 引き継がれて検知が固着する心配はない
      if (response.status === 401) {
        result.authError = true;
      }
      return result;
    }

    let data;
    try {
      data = await response.json();
    } catch {
      console.error(`checkStream: JSON parse error for ${channelName}`);
      return { ...channel, status: 'error', lastError: 'JSON parse error' };
    }

    if (!Array.isArray(data?.data)) {
      console.error(`checkStream: Invalid response for ${channelName}`, data);
      return { ...channel, status: 'error', lastError: 'Invalid response' };
    }

    if (data.data.length > 0) {
      const stream = data.data[0];

      // /helix/channels から is_branded_content を取得
      // (/helix/streams にはこのフィールドがないため)
      let is_branded_content = false;
      try {
        const channelInfoUrl = `https://api.twitch.tv/helix/channels?broadcaster_id=${stream.user_id}`;
        const channelResponse = await fetchWithRetry(channelInfoUrl, options);
        if (channelResponse.ok) {
          let channelData;
          try {
            channelData = await channelResponse.json();
          } catch {
            console.error(`checkStream: JSON parse error for channel info ${channelName}`);
          }
          if (channelData && channelData.data && channelData.data.length > 0) {
            is_branded_content = channelData.data[0].is_branded_content === true;
          }
        }
      } catch (error) {
        console.error(`checkStream: Error fetching channel info for ${channelName}:`, error);
      }

      console.log('online', channelName, {
        is_branded_content,
        game_name: stream.game_name
      });

      return {
        ...channel,
        onLive: true,
        streamId: stream.id,
        started_at: stream.started_at,
        game_name: stream.game_name,
        game_id: stream.game_id,
        tags: stream.tags,
        title: stream.title,
        viewer_count: stream.viewer_count,
        is_branded_content,
        status: 'online',
        lastChecked: Date.now()
      };
    } else {
      console.log('offline', channelName);
      return {
        ...channel,
        onLive: false,
        status: 'offline',
        lastChecked: Date.now()
      };
    }
  } catch (error) {
    if (error.name === 'AbortError') {
      console.error(`checkStream: Timeout for ${channelName}`);
      return { ...channel, status: 'error', lastError: 'Timeout' };
    }
    console.error(`checkStream: Error for ${channelName}:`, error);
    return { ...channel, status: 'error', lastError: error.message };
  }
}

//==== フォロー中チャンネル監視（Issue #151）====
// 手動追加 channels とは分離した専用ランタイム状態 followedMonitorState で
// 1分に1チャンネルだけ巡回する分散チェック。フォロー対象を一覧・channels へ
// 一切追加しない。

export const FOLLOWED_CHECK_ALARM = 'followedChannelCheck';
export const FOLLOWED_RECHECK_MAX_HOURS = 6;
export const FOLLOWED_RECHECK_MIN_MS = 60 * 1000;
export const FOLLOWED_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const FOLLOWED_BACKOFF_MS = [60 * 1000, 5 * 60 * 1000, 15 * 60 * 1000];
export const FOLLOWED_STATE_KEY = 'followedMonitorState';

let _followedTickRunning = false;

function _defaultFollowedMonitorState() {
  return { lastFollowListRefreshAt: 0, entries: {} };
}

async function _getFollowedState() {
  const data = await chrome.storage.local.get(FOLLOWED_STATE_KEY);
  const state = data[FOLLOWED_STATE_KEY];
  return state && typeof state === 'object' ? state : _defaultFollowedMonitorState();
}

async function _saveFollowedState(state) {
  await chrome.storage.local.set({ [FOLLOWED_STATE_KEY]: state });
}

function _randomBetween(min, max) {
  return min + Math.floor(Math.random() * Math.max(1, max - min));
}

function _staggeredDelay(index) {
  // 初回巡回は1分ずつずらして一斉実行を避ける
  return (index + 1) * 60 * 1000;
}

function _nextCheckDelay() {
  return _randomBetween(FOLLOWED_RECHECK_MIN_MS, FOLLOWED_RECHECK_MAX_HOURS * 60 * 60 * 1000);
}

function _backoffDelay(entry) {
  const fails = (entry.consecutiveFailures || 0) + 1;
  entry.consecutiveFailures = fails;
  const idx = Math.min(fails - 1, FOLLOWED_BACKOFF_MS.length - 1);
  return FOLLOWED_BACKOFF_MS[idx];
}

async function _manualChannelNames() {
  const data = await chrome.storage.local.get('channels');
  return new Set((data.channels || [])
    .filter(c => c && c.name)
    .map(c => normalizeChannelName(c.name).toLowerCase()));
}

// GET /helix/channels/followed の全ページ取得（user:read:follows scope）
export async function fetchFollowedChannels(oauthToken, userId) {
  const options = {
    headers: { 'Client-ID': clientId, 'Authorization': 'Bearer ' + oauthToken },
  };
  const channels = [];
  let cursor = '';
  // フォロー総数は無限でないためページ上限を設ける（10件×100=1000上限相当を超えない安全弁）
  for (let page = 0; page < 100; page++) {
    const url = `https://api.twitch.tv/helix/channels/followed?user_id=${encodeURIComponent(userId)}&first=100${cursor ? `&after=${encodeURIComponent(cursor)}` : ''}`;
    const response = await fetchWithRetry(url, options);
    if (!response.ok) {
      const error = new Error(`HTTP ${response.status}`);
      error.status = response.status;
      throw error;
    }
    const data = await response.json();
    if (!Array.isArray(data.data)) break;
    channels.push(...data.data);
    cursor = data.pagination?.cursor || '';
    if (!cursor) break;
  }
  return channels;
}

// /oauth2/validate で user_id と scopes を取得する
export async function validateTokenScopes(oauthToken) {
  const response = await fetch('https://id.twitch.tv/oauth2/validate', {
    headers: { 'Authorization': 'OAuth ' + oauthToken },
  });
  if (!response.ok) return null;
  const data = await response.json();
  return {
    userId: data.user_id || data.login,
    scopes: Array.isArray(data.scopes) ? data.scopes : [],
  };
}

// フォロー一覧を専用状態へ差分同期する。手動追加済みは除外。
export async function syncFollowedChannels() {
  const data = await chrome.storage.local.get(['isMonitorAllFollowedChannels', 'oauth_token', 'channels']);
  if (!data.isMonitorAllFollowedChannels) return { skipped: 'disabled' };
  const token = migrateOAuthToken(data.oauth_token);
  if (!token) return { skipped: 'no_token' };

  const validation = await validateTokenScopes(token);
  if (!validation) return { skipped: 'invalid_token' };
  if (!validation.scopes.includes('user:read:follows')) {
    return { needScope: 'user:read:follows' };
  }

  const followed = await fetchFollowedChannels(token, validation.userId);
  const state = await _getFollowedState();
  const manualNames = await _manualChannelNames();
  const seenIds = new Set();
  let added = 0;
  let removed = 0;

  followed.forEach((c, index) => {
    const id = String(c.broadcaster_id || '');
    const login = c.broadcaster_login || c.broadcaster_name || '';
    if (!id || !login) return;
    seenIds.add(id);
    if (manualNames.has(login.toLowerCase())) {
      // 手動追加済みはフォロー巡回の対象外（手動設定を優先）
      if (state.entries[id]) {
        delete state.entries[id];
        removed++;
      }
      return;
    }
    if (!state.entries[id]) {
      state.entries[id] = {
        login,
        nextCheckAt: Date.now() + _staggeredDelay(index),
        lastStreamId: null,
        isLive: false,
        hasBeenOpened: false,
        snoozedForCurrentStream: false,
        consecutiveFailures: 0,
      };
      added++;
    }
  });

  for (const id of Object.keys(state.entries)) {
    if (!seenIds.has(id)) {
      delete state.entries[id];
      removed++;
    }
  }

  state.lastFollowListRefreshAt = Date.now();
  await _saveFollowedState(state);
  await _ensureFollowedAlarm();
  return { total: Object.keys(state.entries).length, added, removed };
}

async function _ensureFollowedAlarm() {
  const data = await chrome.storage.local.get('isMonitorAllFollowedChannels');
  const existing = await chrome.alarms.get(FOLLOWED_CHECK_ALARM);
  if (data.isMonitorAllFollowedChannels) {
    if (!existing) {
      chrome.alarms.create(FOLLOWED_CHECK_ALARM, { periodInMinutes: 1 });
    }
  } else if (existing) {
    await chrome.alarms.clear(FOLLOWED_CHECK_ALARM);
  }
}

export async function ensureFollowedCheckAlarm() {
  await _ensureFollowedAlarm();
}

// 巡回直前の重複確認を含む1件だけのチェック。サービスワーカー重複実行はロックで抑止。
export async function followedChannelTick() {
  if (_followedTickRunning) return { skipped: 'locked' };
  _followedTickRunning = true;
  try {
    return await _followedChannelTickInner();
  } finally {
    _followedTickRunning = false;
  }
}

async function _followedChannelTickInner() {
  const data = await chrome.storage.local.get([
    'isMonitorAllFollowedChannels', 'oauth_token', 'isEnabled',
    'isEnabledNotifications', 'isEnabledMaxTabs', 'maxTabCount',
    'isEnabledAutoClose',
  ]);
  if (!data.isMonitorAllFollowedChannels) return { skipped: 'disabled' };
  const token = migrateOAuthToken(data.oauth_token);
  if (!token) return { skipped: 'no_token' };

  const state = await _getFollowedState();
  const now = Date.now();
  const entryId = Object.keys(state.entries)
    .filter(id => (state.entries[id].nextCheckAt || 0) <= now)
    .sort((a, b) => state.entries[a].nextCheckAt - state.entries[b].nextCheckAt)[0];
  if (!entryId) return { skipped: 'none_due' };

  const entry = state.entries[entryId];
  const login = entry.login;
  const manualNames = await _manualChannelNames();
  if (manualNames.has(login.toLowerCase())) {
    // 巡回直前の再確認: 手動登録済みに昇格したらフォロー側から外す
    delete state.entries[entryId];
    await _saveFollowedState(state);
    return { skipped: 'manual' };
  }

  // 個別設定を持たない仮想チャンネル（全体設定に従う）
  const virtualChannel = {
    name: login,
    broadcasterId: entryId,
    onLive: false,
    onLiveOpen: true,
    notificationSetting: 'global',
    isPriority: false,
    blockedCategoryList: [],
    allowedCategoryList: [],
    allowedOnlyCategoryList: [],
    brandedContentSetting: 'global',
    snoozed: false,
    hasBeenOpened: false,
  };

  const checked = await checkStream(virtualChannel, token);
  if (!checked) {
    entry.nextCheckAt = now + _backoffDelay(entry);
    await _saveFollowedState(state);
    return { checked: login, error: 'no_result' };
  }

  const newLive = checked.onLive === true;
  const newStreamId = checked.streamId || null;
  const streamChanged = newStreamId && newStreamId !== entry.lastStreamId;

  if (checked.status === 'error') {
    entry.nextCheckAt = now + _backoffDelay(entry);
    entry.isLive = false;
    await _saveFollowedState(state);
    return { checked: login, error: checked.lastError || 'error' };
  }
  entry.consecutiveFailures = 0;

  // 通知判定（同一配信で1回のみ）
  if (newLive && data.isEnabledNotifications && !entry.isLive && !streamChanged) {
    // オフライン→オンライン移行で通知（entry.isLive が false の間だけ）
    if (!entry.notifiedForStreamId || entry.notifiedForStreamId !== newStreamId) {
      showNotification({ ...checked, notificationSetting: 'global' });
      entry.notifiedForStreamId = newStreamId;
    }
  } else if (newLive && streamChanged) {
    entry.notifiedForStreamId = null;
    if (data.isEnabledNotifications) {
      showNotification({ ...checked, notificationSetting: 'global' });
      entry.notifiedForStreamId = newStreamId;
    }
  }

  // 自動オープン判定
  let opened = false;
  if (newLive && data.isEnabled) {
    const openCandidate = { ...checked, onLiveOpen: true };
    if (streamChanged) {
      entry.hasBeenOpened = false;
      entry.snoozedForCurrentStream = false;
    }
    if (await shouldOpenChannel(openCandidate) && !entry.hasBeenOpened && !entry.snoozedForCurrentStream) {
      const withinLimit = !data.isEnabledMaxTabs || (await countTwitchChannelTabs()) < (data.maxTabCount || 5);
      if (withinLimit) {
        const tabs = await chrome.tabs.query({ url: `*://*.twitch.tv/${login.toLowerCase()}*` });
        const already = tabs.some(t => {
          const tabName = parseTwitchChannelUrl(t.url);
          return tabName && tabName.toLowerCase() === login.toLowerCase();
        });
        if (!already) {
          await openInManagedWindow(login);
          opened = true;
          entry.hasBeenOpened = true;
        }
      }
    }
  }

  // 自動クローズ判定（フォロー側から開いたタブも対象）
  if (!newLive && data.isEnabledAutoClose && entry.isLive) {
    try {
      const tabs = await chrome.tabs.query({});
      for (const tab of tabs) {
        if (!tab.url) continue;
        const tabName = parseTwitchChannelUrl(tab.url);
        if (tabName && tabName.toLowerCase() === login.toLowerCase()) {
          chrome.tabs.remove(tab.id).catch(() => {});
        }
      }
    } catch (e) {
      console.error('followedChannelTick auto-close error:', e);
    }
  }

  entry.isLive = newLive;
  if (newStreamId) entry.lastStreamId = newStreamId;
  entry.nextCheckAt = now + _nextCheckDelay();
  await _saveFollowedState(state);
  return { checked: login, live: newLive, opened };
}

// ユーザーが開いたタブを閉じたときに呼ぶ（同一配信の再オープン抑止）
export async function markFollowedChannelClosed(login) {
  if (!login) return;
  const state = await _getFollowedState();
  const normalized = login.toLowerCase();
  const id = Object.keys(state.entries).find(
    k => state.entries[k].login?.toLowerCase() === normalized);
  if (id) {
    state.entries[id].snoozedForCurrentStream = true;
    await _saveFollowedState(state);
  }
}
