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

@Injectable()
export class XScraperService {
  private readonly logger = new Logger(XScraperService.name);
  private cachedQueryIds: { userByScreenName: string; userTweets: string; fetchedAt: number } | null = null;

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

  private async resolveGraphqlQueryIds(cookieHeader: string, forceRefresh = false): Promise<{ userByScreenName: string; userTweets: string }> {
    const sixHoursMs = 6 * 60 * 60 * 1000;
    if (!forceRefresh && this.cachedQueryIds && Date.now() - this.cachedQueryIds.fetchedAt < sixHoursMs) {
      return {
        userByScreenName: this.cachedQueryIds.userByScreenName,
        userTweets: this.cachedQueryIds.userTweets,
      };
    }

    const htmlRes = await axios.get<string>('https://x.com/explore', {
      headers: {
        'user-agent': USER_AGENT,
        ...(cookieHeader ? { cookie: cookieHeader } : {}),
      },
      timeout: 20000,
      validateStatus: () => true,
    });

    if (htmlRes.status >= 400 || typeof htmlRes.data !== 'string') {
      throw new Error(`Failed to load X web bundle (HTTP ${htmlRes.status})`);
    }

    const mainJsMatches = htmlRes.data.match(/https:\/\/abs\.twimg\.com\/[^"'\s<>]*\/main\.[^"'\s<>]+\.js/g);
    if (!mainJsMatches || mainJsMatches.length === 0) {
      throw new Error('Could not locate X main.js bundle for GraphQL query IDs.');
    }

    const jsRes = await axios.get<string>(mainJsMatches[0], {
      headers: { 'user-agent': USER_AGENT },
      timeout: 20000,
    });

    const userMatch = jsRes.data.match(/queryId:"([^"]+)",operationName:"UserByScreenName"/);
    const tweetsMatch = jsRes.data.match(/queryId:"([^"]+)",operationName:"UserTweets"/);

    if (!userMatch?.[1] || !tweetsMatch?.[1]) {
      throw new Error('Could not extract UserByScreenName / UserTweets GraphQL query IDs.');
    }

    this.cachedQueryIds = {
      userByScreenName: userMatch[1],
      userTweets: tweetsMatch[1],
      fetchedAt: Date.now(),
    };

    return {
      userByScreenName: this.cachedQueryIds.userByScreenName,
      userTweets: this.cachedQueryIds.userTweets,
    };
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
    const variables = JSON.stringify({ screen_name: username, withSafetyModeUserFields: true });
    const features = JSON.stringify({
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
      const resp = await axios.get(`https://x.com/i/api/graphql/${qids.userByScreenName}/UserByScreenName`, {
        params: { variables, features },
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
      if ((resp.status === 400 || resp.status === 404) && attempt === 0) {
        qids = await this.resolveGraphqlQueryIds(cookieHeader, true);
        continue;
      }
      if (resp.status !== 200) {
        throw new Error(`X UserByScreenName failed with HTTP ${resp.status}`);
      }

      const restId = resp.data?.data?.user?.result?.rest_id;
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
    const xUserId = params.cachedRestId || (await this.fetchUserRestId(username, cookieHeader, ct0));
    let qids = await this.resolveGraphqlQueryIds(cookieHeader);

    const tvars = JSON.stringify({
      userId: xUserId,
      count: 20,
      includePromotedContent: false,
      withQuickPromoteEligibilityTweetFields: false,
      withVoice: true,
      withV2Timeline: true,
    });
    const tfeats = JSON.stringify({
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
      const resp = await axios.get(`https://x.com/i/api/graphql/${qids.userTweets}/UserTweets`, {
        params: { variables: tvars, features: tfeats },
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
      if ((resp.status === 400 || resp.status === 404) && attempt === 0) {
        qids = await this.resolveGraphqlQueryIds(cookieHeader, true);
        continue;
      }
      if (resp.status !== 200 || typeof resp.data !== 'object') {
        throw new XEmptyResponseError(`X UserTweets failed for @${username} (HTTP ${resp.status}).`);
      }

      const tweets = this.parseUserTweetsPayload(resp.data, username, params.stripTcoLinks ?? true);
      if (tweets.length === 0) {
        // Check if timeline instructions exist at all; an account with 0 tweets shouldn't be treated as auth error
        const instructions = resp.data?.data?.user?.result?.timeline?.timeline?.instructions;
        if (!Array.isArray(instructions)) {
          throw new XEmptyResponseError(`No timeline instructions returned for @${username}.`);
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
    if (node.legacy && typeof node.legacy === 'object' && (node.rest_id || node.legacy.id_str)) {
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
      if (key === 'retweeted_status_result' || key === 'quoted_status_result') {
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

  private extractHighResMedia(legacy: any): {
    imageUrls: string[];
    videoUrls: string[];
    mediaTcoUrls: string[];
    hasNonPhoto: boolean;
  } {
    let extMedia = legacy?.extended_entities?.media;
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

      const isRetweet = Boolean(
        legacy.retweeted_status_result || String(legacy.full_text || '').startsWith('RT @'),
      );
      const isReply = Boolean(legacy.in_reply_to_status_id_str);
      const isQuote = Boolean(legacy.is_quote_status || tweetObj.quoted_status_result);

      let contentObj = tweetObj;
      let contentLegacy = legacy;
      if (isRetweet && legacy.retweeted_status_result && typeof legacy.retweeted_status_result === 'object') {
        const unwrappedRt = this.unwrapTweetResult(legacy.retweeted_status_result.result);
        if (unwrappedRt) {
          contentObj = unwrappedRt;
          contentLegacy = unwrappedRt.legacy || legacy;
        }
      }

      const noteText = contentObj?.note_tweet?.note_tweet_results?.result?.text;
      const rawText = String(noteText || contentLegacy.full_text || contentLegacy.text || '');
      const { imageUrls, videoUrls, mediaTcoUrls, hasNonPhoto } = this.extractHighResMedia(contentLegacy);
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
