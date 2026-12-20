import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export class XRateLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'XRateLimitError';
  }
}

export class XAuthRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'XAuthRequiredError';
  }
}

export class XEmptyResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'XEmptyResponseError';
  }
}

export interface ParsedTweet {
  tweetId: string;
  username: string;
  rawText: string;
  cleanedText: string;
  imageUrls: string[];
  videoUrls: string[];
  isRetweet: boolean;
  isReply: boolean;
  isQuote: boolean;
  hasNonPhotoMedia: boolean;
}

const PUBLIC_BEARER_TOKEN =
  'Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TRAILING_TCO_RE = /(?:\s*https?:\/\/t\.co\/[A-Za-z0-9]+)+\s*$/;
const ANY_TCO_RE = /https?:\/\/t\.co\/[A-Za-z0-9]+/g;

export interface GraphqlOperationSpec {
  queryId: string;
  operationName: string;
  mode: 'x-web' | 'legacy';
  providedVarNames: string[];
}

export interface ResolvedQueryIds {
  userByScreenName: GraphqlOperationSpec;
  userTimeline: GraphqlOperationSpec;
  fetchedAt: number;
}

@Injectable()
export class XScraperService {
  private readonly logger = new Logger(XScraperService.name);
  private cachedQueryIds: ResolvedQueryIds | null = null;

  normalizeXInput(rawInput: string): { username: string; profileUrl: string } {
    const text = (rawInput || '').trim();
    if (!text) {
      throw new Error('Enter an X username or profile URL.');
    }

    const urlMatch = text.match(
      /^https?:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com)\/@?([A-Za-z0-9_]{1,15})(?:[/?#].*)?$/i,
    );
    let username = '';
    if (urlMatch) {
      username = urlMatch[1];
    } else {
      username = text.replace(/^@+/, '').trim().replace(/^\/+|\/+$/g, '');
      if (!/^[A-Za-z0-9_]{1,15}$/.test(username)) {
        throw new Error('Invalid X username. Use @username or https://x.com/username.');
      }
    }

    const normalized = username.toLowerCase();
    return { username: normalized, profileUrl: `https://x.com/${normalized}` };
  }

  /**
   * Accepts either a Cookie header string ("auth_token=...; ct0=...") or a JSON array
   * of cookie objects exported from a browser extension, and normalizes to a header string.
   */
  parseCookieInput(raw: string): { cookieHeader: string; ct0: string; hasAuthToken: boolean } {
    const trimmed = (raw || '').trim();
    if (!trimmed) {
      return { cookieHeader: '', ct0: '', hasAuthToken: false };
    }

    const pairs: Record<string, string> = {};
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.cookies) ? parsed.cookies : [];
        for (const c of list) {
          if (c && c.name && c.value) {
            pairs[String(c.name)] = String(c.value);
          }
        }
      } catch {
        throw new Error('Invalid cookie JSON format.');
      }
    } else {
      for (const part of trimmed.split(';')) {
        const idx = part.indexOf('=');
        if (idx > 0) {
          const name = part.slice(0, idx).trim();
          const value = part.slice(idx + 1).trim();
          if (name && value) {
            pairs[name] = value;
          }
        }
      }
    }

    const cookieHeader = Object.entries(pairs)
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
    const ct0 = pairs['ct0'] || '';
    const hasAuthToken = Boolean(pairs['auth_token']);

    return { cookieHeader, ct0, hasAuthToken };
  }

  private decodeHtmlEntities(text: string): string {
    if (!text) return '';
    return text
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
        try {
          return String.fromCodePoint(parseInt(hex, 16));
        } catch {
          return _;
        }
      })
      .replace(/&#(\d+);/g, (_, dec) => {
        try {
          return String.fromCodePoint(parseInt(dec, 10));
        } catch {
          return _;
        }
      });
  }

  cleanTweetCaption(rawText: string, mediaTcoUrls: string[], stripTcoLinks = true): string {
    let text = this.decodeHtmlEntities(rawText || '');

    if (stripTcoLinks) {
      for (const mediaUrl of mediaTcoUrls) {
        if (mediaUrl) {
          text = text.split(mediaUrl).join('');
        }
      }
      text = text.replace(TRAILING_TCO_RE, '');
      if (!text.replace(ANY_TCO_RE, '').trim()) {
        text = '';
      }
    }

    return text
      .split(/\r?\n/)
      .map((line) => line.replace(/\s+$/g, ''))
      .join('\n')
      .trim();
  }

  /**
   * Extract a Relay GraphQL operation (`queryId` + `providedVariables` keys) from an x-web JS chunk.
   */
  private extractRelayOperation(jsText: string, operationName: string): GraphqlOperationSpec | null {
    const escaped = operationName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(
      `params:\\{id:[\`"']([^\`"']+)[\`"'],metadata:\\{[^}]*\\},name:[\`"']${escaped}[\`"'],operationKind:[\`"']query[\`"']`,
    );
    const match = jsText.match(re);
    if (!match?.[1]) return null;

    const providedVarNames: string[] = [];
    const afterIdx = (match.index ?? 0) + match[0].length;
    const tail = jsText.slice(afterIdx, afterIdx + 4000);
    const provStart = tail.match(/providedVariables:\s*\{/);
    if (provStart && provStart.index !== undefined) {
      const braceStart = provStart.index + provStart[0].length;
      const closeIdx = tail.indexOf('}', braceStart);
      if (closeIdx !== -1) {
        const block = tail.slice(braceStart, closeIdx);
        for (const keyMatch of block.matchAll(/([A-Za-z0-9_]+)\s*:/g)) {
          if (keyMatch[1] && !providedVarNames.includes(keyMatch[1])) {
            providedVarNames.push(keyMatch[1]);
          }
        }
      }
    }

    return {
      queryId: match[1],
      operationName,
      mode: 'x-web',
      providedVarNames,
    };
  }

  /**
   * Discover live GraphQL query IDs from an X profile HTML page (supports both new Vite/Relay x-web and legacy main.js).
   */
  private async discoverQueryIdsFromHtml(html: string): Promise<{
    userByScreenName: GraphqlOperationSpec | null;
    userTimeline: GraphqlOperationSpec | null;
  }> {
    let userByScreenName: GraphqlOperationSpec | null = null;
    let userTimeline: GraphqlOperationSpec | null = null;

    // 1. New Vite/Relay x-web bundles (https://abs.twimg.com/x-web/...)
    const xWebUrls = Array.from(
      new Set(html.match(/https:\/\/abs\.twimg\.com\/x-web\/[^"'\s<>]+\.js/g) || []),
    );

    if (xWebUrls.length > 0) {
      const entryUrl = xWebUrls.find((u) => /entry-client-[^/]+\.js/.test(u)) || xWebUrls[0];
      const xWebBase = entryUrl.replace(/\/[^/]+$/, '/');

      const candidateUrls = new Set<string>();
      for (const u of xWebUrls) {
        if (!u.includes('vendor') && !u.includes('entry-client-')) {
          candidateUrls.add(u);
        }
      }

      try {
        const entryRes = await axios.get<string>(entryUrl, {
          headers: { 'user-agent': USER_AGENT },
          timeout: 20000,
        });
        if (typeof entryRes.data === 'string') {
          const startupImports = entryRes.data.match(/assets\/startup[^"'\s`]+\.js/g) || [];
          for (const rel of startupImports) {
            if (!rel.includes('vendor')) {
              candidateUrls.add(`${xWebBase}${rel}`);
            }
          }
        }
      } catch (err: any) {
        this.logger.warn(`Failed to fetch X entry-client bundle (${entryUrl}): ${err?.message || err}`);
      }

      const chunks = Array.from(candidateUrls);
      const batchSize = 12;
      for (let i = 0; i < chunks.length && (!userByScreenName || !userTimeline); i += batchSize) {
        const batch = chunks.slice(i, i + batchSize);
        await Promise.all(
          batch.map(async (chunkUrl) => {
            if (userByScreenName && userTimeline) return;
            try {
              const res = await axios.get<string>(chunkUrl, {
                headers: { 'user-agent': USER_AGENT },
                timeout: 15000,
              });
              if (typeof res.data !== 'string') return;
              if (!userByScreenName) {
                userByScreenName = this.extractRelayOperation(res.data, 'UserByScreenName');
              }
              if (!userTimeline) {
                userTimeline =
                  this.extractRelayOperation(res.data, 'UserOriginalsTimeline') ||
                  this.extractRelayOperation(res.data, 'UserTweets');
              }
            } catch {
              // Ignore transient individual chunk fetch failure
            }
          }),
        );
      }
    }

    // 2. Legacy responsive-web main.<hash>.js fallback
    if (!userByScreenName || !userTimeline) {
      const mainJsMatches = html.match(/https:\/\/abs\.twimg\.com\/[^"'\s<>]*\/main\.[^"'\s<>]+\.js/g);
      if (mainJsMatches && mainJsMatches.length > 0) {
        try {
          const jsRes = await axios.get<string>(mainJsMatches[0], {
            headers: { 'user-agent': USER_AGENT },
            timeout: 20000,
          });
          const js = typeof jsRes.data === 'string' ? jsRes.data : '';
          const userMatch = js.match(/queryId:"([^"]+)",operationName:"UserByScreenName"/);
          const tweetsMatch = js.match(/queryId:"([^"]+)",operationName:"UserTweets"/);
          if (!userByScreenName && userMatch?.[1]) {
            userByScreenName = {
              queryId: userMatch[1],
              operationName: 'UserByScreenName',
              mode: 'legacy',
              providedVarNames: [],
            };
          }
          if (!userTimeline && tweetsMatch?.[1]) {
            userTimeline = {
              queryId: tweetsMatch[1],
              operationName: 'UserTweets',
              mode: 'legacy',
              providedVarNames: [],
            };
          }
        } catch (err: any) {
          this.logger.warn(`Failed to fetch legacy main.js bundle: ${err?.message || err}`);
        }
      }
    }

    return { userByScreenName, userTimeline };
  }

  private async resolveGraphqlQueryIds(cookieHeader: string, forceRefresh = false): Promise<ResolvedQueryIds> {
    const sixHoursMs = 6 * 60 * 60 * 1000;
    if (!forceRefresh && this.cachedQueryIds && Date.now() - this.cachedQueryIds.fetchedAt < sixHoursMs) {
      return this.cachedQueryIds;
    }

    // Profile pages preload both entry-client (startup -> UserByScreenName) and UserOriginalsTimeline chunks.
    // Try authenticated HTML first if cookies exist, then fall back to guest HTML so stale cookies never block discovery.
    const attempts: Array<{ cookies: string; label: string }> = cookieHeader
      ? [
          { cookies: cookieHeader, label: 'authenticated' },
          { cookies: '', label: 'guest' },
        ]
      : [{ cookies: '', label: 'guest' }];

    let lastStatus = 0;
    let lastHtmlSnippet = '';

    for (const attempt of attempts) {
      const htmlRes = await axios.get<string>('https://x.com/elonmusk', {
        headers: {
          'user-agent': USER_AGENT,
          accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          ...(attempt.cookies ? { cookie: attempt.cookies } : {}),
        },
        timeout: 20000,
        validateStatus: () => true,
      });

      lastStatus = htmlRes.status;
      if (htmlRes.status >= 400 || typeof htmlRes.data !== 'string') {
        continue;
      }
      lastHtmlSnippet = htmlRes.data.slice(0, 500);

      const { userByScreenName, userTimeline } = await this.discoverQueryIdsFromHtml(htmlRes.data);
      if (userByScreenName && userTimeline) {
        this.cachedQueryIds = {
          userByScreenName,
          userTimeline,
          fetchedAt: Date.now(),
        };
        this.logger.log(
          `Resolved X GraphQL IDs (${attempt.label}, ${userTimeline.mode}): ${userByScreenName.operationName}=${userByScreenName.queryId}, ${userTimeline.operationName}=${userTimeline.queryId}`,
        );
        return this.cachedQueryIds;
      }
    }

    this.logger.error(
      `X bundle discovery failed (last HTTP ${lastStatus}). HTML head: ${lastHtmlSnippet.replace(/\s+/g, ' ')}`,
    );
    throw new Error('Could not locate X web bundle or extract GraphQL query IDs.');
  }

  private buildHeaders(cookieHeader: string, ct0: string, username: string) {
    return {
      authorization: PUBLIC_BEARER_TOKEN,
      'x-csrf-token': ct0,
      'x-twitter-active-user': 'yes',
      'x-twitter-auth-type': 'OAuth2Session',
      'x-twitter-client-language': 'en',
      cookie: cookieHeader,
      'user-agent': USER_AGENT,
      referer: `https://x.com/${username}`,
    };
  }

  async fetchUserRestId(username: string, cookieHeader: string, ct0: string): Promise<string> {
    let qids = await this.resolveGraphqlQueryIds(cookieHeader);
    const legacyFeatures = JSON.stringify({
      hidden_profile_subscriptions_enabled: true,
      rweb_tipjar_consumption_enabled: true,
      responsive_web_graphql_exclude_directive_enabled: true,
      verified_phone_label_enabled: false,
      subscriptions_verification_info_is_identity_verified_enabled: true,
      subscriptions_verification_info_verified_match_results_enabled: true,
      creator_subscriptions_tweet_preview_api_enabled: true,
      responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
      responsive_web_graphql_timeline_navigation_enabled: true,
    });

    for (let attempt = 0; attempt < 2; attempt++) {
      const spec = qids.userByScreenName;
      const isXWeb = spec.mode === 'x-web';
      const variablesObj: Record<string, any> = isXWeb
        ? { screenName: username, withIdentity: true }
        : { screen_name: username, withSafetyModeUserFields: true };
      for (const pv of spec.providedVarNames) {
        variablesObj[pv] = false;
      }

      const resp = await axios.get(`https://x.com/i/api/graphql/${spec.queryId}/${spec.operationName}`, {
        params: isXWeb
          ? { variables: JSON.stringify(variablesObj) }
          : { variables: JSON.stringify(variablesObj), features: legacyFeatures },
        headers: this.buildHeaders(cookieHeader, ct0, username),
        timeout: 20000,
        validateStatus: () => true,
      });

      if (resp.status === 429) {
        throw new XRateLimitError(`X returned HTTP 429 rate limit while looking up @${username}.`);
      }
      if (resp.status === 401 || resp.status === 403) {
        throw new XAuthRequiredError(`X session expired or denied access (HTTP ${resp.status}). Update X cookies.`);
      }
      if ((resp.status === 400 || resp.status === 404 || resp.status === 422) && attempt === 0) {
        qids = await this.resolveGraphqlQueryIds(cookieHeader, true);
        continue;
      }
      if (resp.status !== 200) {
        throw new Error(`X UserByScreenName failed with HTTP ${resp.status}`);
      }

      const userResult =
        resp.data?.data?.user_result_by_screen_name?.result ||
        resp.data?.data?.user?.result;
      const restId = userResult?.rest_id;
      if (!restId) {
        throw new XEmptyResponseError(`X user @${username} not found or suspended.`);
      }
      return String(restId);
    }

    throw new XEmptyResponseError(`Failed to resolve @${username} rest_id.`);
  }

  async fetchAccountTweets(params: {
    username: string;
    cookieHeader: string;
    cachedRestId?: string | null;
    stripTcoLinks?: boolean;
  }): Promise<{ tweets: ParsedTweet[]; xUserId: string }> {
    const { cookieHeader, ct0, hasAuthToken } = this.parseCookieInput(params.cookieHeader);
    if (!hasAuthToken || !ct0) {
      throw new XAuthRequiredError('X session cookies (auth_token & ct0) are missing.');
    }

    const username = params.username.toLowerCase();
    let qids = await this.resolveGraphqlQueryIds(cookieHeader);
    let xUserId = params.cachedRestId || '';
    if (!xUserId) {
      xUserId = await this.fetchUserRestId(username, cookieHeader, ct0);
    }

    const legacyTfeats = JSON.stringify({
      rweb_video_screen_enabled: false,
      profile_label_improvements_pcf_label_in_post_enabled: true,
      rweb_tipjar_consumption_enabled: true,
      responsive_web_graphql_exclude_directive_enabled: true,
      verified_phone_label_enabled: false,
      creator_subscriptions_tweet_preview_api_enabled: true,
      responsive_web_graphql_timeline_navigation_enabled: true,
      responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
      premium_content_api_read_enabled: false,
      communities_web_enable_tweet_community_results_fetch: true,
      c9s_tweet_anatomy_moderator_badge_enabled: true,
      responsive_web_grok_analyze_button_fetch_trends_enabled: false,
      responsive_web_grok_analyze_post_followups_enabled: false,
      responsive_web_jetfuel_frame: false,
      responsive_web_grok_share_attachment_enabled: true,
      articles_preview_enabled: true,
      responsive_web_edit_tweet_api_enabled: true,
      graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
      view_counts_everywhere_api_enabled: true,
      longform_notetweets_consumption_enabled: true,
      responsive_web_twitter_article_tweet_consumption_enabled: true,
      tweet_awards_web_tipping_enabled: false,
      responsive_web_grok_show_grok_translated_post: false,
      responsive_web_grok_analysis_button_from_backend: false,
      creator_subscriptions_quote_tweet_preview_api_enabled: false,
      freedom_of_speech_not_reach_fetch_enabled: true,
      standardized_nudges_misinfo: true,
      tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
      longform_notetweets_rich_text_read_enabled: true,
      longform_notetweets_inline_media_enabled: true,
      responsive_web_grok_image_annotation_enabled: false,
      responsive_web_enhance_cards_enabled: false,
    });

    for (let attempt = 0; attempt < 2; attempt++) {
      const spec = qids.userTimeline;
      const isXWeb = spec.mode === 'x-web' && spec.operationName === 'UserOriginalsTimeline';

      const variablesObj: Record<string, any> = isXWeb
        ? {
            count: 20,
            cursor: null,
            screenName: username,
            sortByMostLiked: false,
          }
        : {
            userId: xUserId,
            count: 20,
            includePromotedContent: false,
            withQuickPromoteEligibilityTweetFields: false,
            withVoice: true,
            withV2Timeline: true,
          };
      for (const pv of spec.providedVarNames) {
        variablesObj[pv] = false;
      }

      const resp = await axios.get(`https://x.com/i/api/graphql/${spec.queryId}/${spec.operationName}`, {
        params:
          spec.mode === 'x-web'
            ? { variables: JSON.stringify(variablesObj) }
            : { variables: JSON.stringify(variablesObj), features: legacyTfeats },
        headers: this.buildHeaders(cookieHeader, ct0, username),
        timeout: 25000,
        validateStatus: () => true,
      });

      if (resp.status === 429) {
        throw new XRateLimitError(`X returned HTTP 429 rate limit while checking @${username}.`);
      }
      if (resp.status === 401 || resp.status === 403) {
        throw new XAuthRequiredError(`X session expired or denied access (HTTP ${resp.status}). Update X cookies.`);
      }
      if ((resp.status === 400 || resp.status === 404 || resp.status === 422) && attempt === 0) {
        qids = await this.resolveGraphqlQueryIds(cookieHeader, true);
        continue;
      }
      if (resp.status !== 200 || typeof resp.data !== 'object') {
        throw new XEmptyResponseError(`X ${spec.operationName} failed for @${username} (HTTP ${resp.status}).`);
      }

      const tweets = this.parseUserTweetsPayload(resp.data, username, params.stripTcoLinks ?? true);
      if (tweets.length === 0) {
        const userResult =
          resp.data?.data?.user_result_by_screen_name?.result ||
          resp.data?.data?.user?.result;
        if (userResult?.__typename === 'UserUnavailable') {
          throw new XEmptyResponseError(`X user @${username} is unavailable or suspended.`);
        }
        const instructions =
          userResult?.profile_user_originals_timeline?.timeline?.instructions ||
          userResult?.timeline?.timeline?.instructions;
        if (!Array.isArray(instructions)) {
          const gqlErr = resp.data?.errors?.[0]?.message;
          throw new XEmptyResponseError(
            gqlErr
              ? `X timeline error for @${username}: ${gqlErr}`
              : `No timeline instructions returned for @${username}.`,
          );
        }
      }
      return { tweets, xUserId };
    }

    throw new XEmptyResponseError(`Failed to fetch tweets for @${username}.`);
  }

  private unwrapTweetResult(node: any): any | null {
    if (!node || typeof node !== 'object') return null;
    const typename = node.__typename;
    if (typename === 'TweetTombstone') return null;
    if (typename === 'TweetWithVisibilityResults' && node.tweet && typeof node.tweet === 'object') {
      node = node.tweet;
    }
    const hasBody =
      (node.legacy && typeof node.legacy === 'object') ||
      (node.details && typeof node.details === 'object');
    if (hasBody && (node.rest_id || node.legacy?.id_str)) {
      return node;
    }
    return null;
  }

  private collectTweetNodes(obj: any, collected: any[]): void {
    if (Array.isArray(obj)) {
      for (const item of obj) {
        this.collectTweetNodes(item, collected);
      }
      return;
    }
    if (!obj || typeof obj !== 'object') return;
    if ('promotedMetadata' in obj) return;

    if (obj.tweet_results && typeof obj.tweet_results === 'object') {
      const unwrapped = this.unwrapTweetResult(obj.tweet_results.result);
      if (unwrapped) {
        collected.push(unwrapped);
      }
    }

    for (const [key, value] of Object.entries(obj)) {
      if (
        key === 'retweeted_status_result' ||
        key === 'quoted_status_result' ||
        key === 'quoted_tweet_results' ||
        key === 'retweeted_tweet_results'
      ) {
        continue;
      }
      this.collectTweetNodes(value, collected);
    }
  }

  private extractScreenName(tweetObj: any, fallbackUsername: string): string {
    const userRes = tweetObj?.core?.user_results?.result;
    if (userRes && typeof userRes === 'object') {
      const name = userRes?.core?.screen_name || userRes?.legacy?.screen_name;
      if (name) return String(name).toLowerCase();
    }
    return fallbackUsername.toLowerCase();
  }

  private extractHighResMedia(
    tweetObj: any,
    legacy: any,
    rawText: string,
  ): {
    imageUrls: string[];
    videoUrls: string[];
    mediaTcoUrls: string[];
    hasNonPhoto: boolean;
  } {
    let extMedia = Array.isArray(tweetObj?.media_entities2) && tweetObj.media_entities2.length > 0
      ? tweetObj.media_entities2
      : legacy?.extended_entities?.media;
    if (!Array.isArray(extMedia)) {
      extMedia = legacy?.entities?.media;
    }
    if (!Array.isArray(extMedia)) {
      return { imageUrls: [], videoUrls: [], mediaTcoUrls: [], hasNonPhoto: false };
    }

    const imageUrls: string[] = [];
    const videoUrls: string[] = [];
    const mediaTcoUrls: string[] = [];
    let hasNonPhoto = false;

    for (const item of extMedia) {
      if (!item || typeof item !== 'object') continue;
      if (item.url) {
        mediaTcoUrls.push(String(item.url));
      } else if (Array.isArray(item.indices) && item.indices.length === 2 && rawText) {
        const sliced = Array.from(rawText)
          .slice(Number(item.indices[0]), Number(item.indices[1]))
          .join('')
          .trim();
        if (/^https?:\/\/t\.co\/[A-Za-z0-9]+$/i.test(sliced)) {
          mediaTcoUrls.push(sliced);
        }
      }
      if (item.type === 'photo') {
        const rawUrl = item.media_url_https || item.media_url || '';
        if (rawUrl) {
          const baseUrl = String(rawUrl).split('?')[0];
          const highRes = `${baseUrl}?format=jpg&name=large`;
          if (!imageUrls.includes(highRes)) {
            imageUrls.push(highRes);
          }
        }
      } else if (item.type === 'video' || item.type === 'animated_gif') {
        hasNonPhoto = true;
        const variants = Array.isArray(item.video_info?.variants) ? item.video_info.variants : [];
        const mp4Variants = variants
          .filter((v: any) => v && v.content_type === 'video/mp4' && v.url)
          .sort((a: any, b: any) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0));
        if (mp4Variants.length > 0 && mp4Variants[0].url) {
          const bestUrl = String(mp4Variants[0].url);
          if (!videoUrls.includes(bestUrl)) {
            videoUrls.push(bestUrl);
          }
        }
      }
    }

    return { imageUrls, videoUrls, mediaTcoUrls, hasNonPhoto };
  }

  parseUserTweetsPayload(payload: any, targetUsername: string, stripTcoLinks = true): ParsedTweet[] {
    const rawNodes: any[] = [];
    this.collectTweetNodes(payload, rawNodes);

    const parsedById = new Map<string, ParsedTweet>();
    const normalizedTarget = targetUsername.toLowerCase();

    for (const tweetObj of rawNodes) {
      const legacy = tweetObj.legacy || {};
      const tweetId = String(tweetObj.rest_id || legacy.id_str || '').trim();
      if (!tweetId || !/^\d+$/.test(tweetId)) continue;

      const tweetFullText = String(tweetObj?.details?.full_text || legacy.full_text || legacy.text || '');
      const isRetweet = Boolean(
        legacy.retweeted_status_result ||
          tweetObj.retweeted_status_result ||
          tweetObj.retweeted_tweet_results ||
          tweetFullText.startsWith('RT @'),
      );
      const isReply = Boolean(
        legacy.in_reply_to_status_id_str ||
          tweetObj.in_reply_to_status_id_str ||
          tweetObj.reply_to_status_results,
      );
      const isQuote = Boolean(
        legacy.is_quote_status ||
          tweetObj.quoted_status_result ||
          tweetObj.quoted_tweet_results,
      );

      let contentObj = tweetObj;
      let contentLegacy = legacy;
      const rtContainer =
        legacy.retweeted_status_result ||
        tweetObj.retweeted_status_result ||
        tweetObj.retweeted_tweet_results;
      if (isRetweet && rtContainer && typeof rtContainer === 'object') {
        const unwrappedRt = this.unwrapTweetResult(rtContainer.result);
        if (unwrappedRt) {
          contentObj = unwrappedRt;
          contentLegacy = unwrappedRt.legacy || legacy;
        }
      }

      const noteText =
        contentObj?.note_tweet?.note_tweet_results?.result?.text ||
        contentObj?.note_tweet_results?.result?.text;
      const rawText = String(
        noteText || contentObj?.details?.full_text || contentLegacy.full_text || contentLegacy.text || '',
      );
      const { imageUrls, videoUrls, mediaTcoUrls, hasNonPhoto } = this.extractHighResMedia(
        contentObj,
        contentLegacy,
        rawText,
      );
      const cleanedText = this.cleanTweetCaption(rawText, mediaTcoUrls, stripTcoLinks);

      const author = this.extractScreenName(tweetObj, targetUsername);
      if (author !== normalizedTarget) continue;

      parsedById.set(tweetId, {
        tweetId,
        username: author,
        rawText,
        cleanedText,
        imageUrls,
        videoUrls,
        isRetweet,
        isReply,
        isQuote,
        hasNonPhotoMedia: hasNonPhoto,
      });
    }

    return Array.from(parsedById.values()).sort((a, b) => {
      const biA = BigInt(a.tweetId);
      const biB = BigInt(b.tweetId);
      return biA < biB ? -1 : biA > biB ? 1 : 0;
    });
  }

  async downloadTweetImages(imageUrls: string[]): Promise<Array<{ buffer: Buffer; filename: string }>> {
    const downloaded: Array<{ buffer: Buffer; filename: string }> = [];

    for (let i = 0; i < Math.min(imageUrls.length, 4); i++) {
      const url = imageUrls[i];
      const baseUrl = url.split('?')[0];
      const candidates = baseUrl !== url ? [url, baseUrl] : [url];

      let success = false;
      let lastErr = 'Download failed';

      for (const candidate of candidates) {
        try {
          const resp = await axios.get<ArrayBuffer>(candidate, {
            responseType: 'arraybuffer',
            headers: { 'user-agent': USER_AGENT },
            timeout: 30000,
          });
          if (resp.status === 200 && resp.data && resp.data.byteLength > 0) {
            const contentType = String(resp.headers['content-type'] || '').toLowerCase();
            const ext = contentType.includes('png') ? '.png' : contentType.includes('webp') ? '.webp' : '.jpg';
            downloaded.push({
              buffer: Buffer.from(resp.data),
              filename: `tweet_img_${i + 1}${ext}`,
            });
            success = true;
            break;
          }
          lastErr = `HTTP ${resp.status}`;
        } catch (err: any) {
          lastErr = err?.message || String(err);
        }
      }

      if (!success) {
        throw new Error(`Failed to download tweet image: ${lastErr}`);
      }
    }

    return downloaded;
  }

  /**
   * Download an X MP4 video/GIF and strip all container/stream metadata via FFmpeg.
   */
  async downloadAndStripVideo(videoUrl: string, stripMetadata = true): Promise<Buffer> {
    const resp = await axios.get<ArrayBuffer>(videoUrl, {
      responseType: 'arraybuffer',
      headers: { 'user-agent': USER_AGENT },
      timeout: 60000,
    });

    if (resp.status !== 200 || !resp.data || resp.data.byteLength < 1024) {
      throw new Error(`Failed to download X video (HTTP ${resp.status})`);
    }

    const rawBuf = Buffer.from(resp.data);
    if (!stripMetadata) {
      return rawBuf;
    }

    const stamp = `${Date.now()}_${Math.floor(Math.random() * 100000)}`;
    const rawPath = path.join(os.tmpdir(), `xvid_raw_${stamp}.mp4`);
    const cleanPath = path.join(os.tmpdir(), `xvid_clean_${stamp}.mp4`);

    try {
      fs.writeFileSync(rawPath, rawBuf);
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const ffmpegPath: string | null = require('ffmpeg-static');
      if (!ffmpegPath) {
        throw new Error('ffmpeg-static binary not found for video metadata removal');
      }

      await execFileAsync(
        ffmpegPath,
        [
          '-loglevel',
          'error',
          '-y',
          '-i',
          rawPath,
          '-map_metadata',
          '-1',
          '-fflags',
          '+bitexact',
          '-flags:v',
          '+bitexact',
          '-flags:a',
          '+bitexact',
          '-c',
          'copy',
          '-movflags',
          '+faststart',
          cleanPath,
        ],
        { timeout: 60000 },
      );

      if (!fs.existsSync(cleanPath) || fs.statSync(cleanPath).size < 1024) {
        throw new Error('FFmpeg produced an invalid stripped video');
      }

      this.logger.log(`Stripped video metadata cleanly (${(fs.statSync(cleanPath).size / 1024).toFixed(0)} KB)`);
      return fs.readFileSync(cleanPath);
    } finally {
      try {
        if (fs.existsSync(rawPath)) fs.unlinkSync(rawPath);
      } catch (_) {}
      try {
        if (fs.existsSync(cleanPath)) fs.unlinkSync(cleanPath);
      } catch (_) {}
    }
  }
}
