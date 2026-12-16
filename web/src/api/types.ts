export const SUBSONIC_API_VERSION = '1.16.1';
export const SUBSONIC_CLIENT_NAME = 'headunit-web';

export const SUBSONIC_ERROR_CODES = {
  GENERIC: 0,
  MISSING_PARAMETER: 10,
  WRONG_CREDENTIALS: 40,
  UNSUPPORTED_AUTH: 42,
  CONFLICTING_AUTH: 43,
  NOT_AUTHORIZED: 50,
  NOT_FOUND: 70,
} as const;

export type SubsonicStatus = 'ok' | 'failed';

export interface APIError {
  code: number;
  message: string;
}

export interface User {
  username: string;
  scrobblingEnabled: boolean;
  adminRole: boolean;
  settingsRole: boolean;
  downloadRole: boolean;
  uploadRole: boolean;
  playlistRole: boolean;
  coverArtRole: boolean;
  commentRole: boolean;
  podcastRole: boolean;
  streamRole: boolean;
  jukeboxRole: boolean;
  shareRole: boolean;
  videoConversionRole: boolean;
  folder: number[];
}

export interface AlbumID3 {
  id: string;
  name: string;
  artist: string;
  artistId: string;
  songCount: number;
  duration: number;
  created?: string;
  year?: number;
  genre?: string;
}

export interface Child {
  id: string;
  parent: string;
  isDir: boolean;
  title: string;
  album: string;
  artist: string;
  track?: number;
  year?: number;
  genre?: string;
  size: number;
  contentType: string;
  suffix?: string;
  duration: number;
  bitRate?: number;
  path: string;
  isVideo: boolean;
  discNumber?: number;
  created?: string;
  albumId: string;
  artistId: string;
  type: string;
}

export interface AlbumWithSongsID3 extends AlbumID3 {
  song: Child[];
}

export interface AlbumList2 {
  album: AlbumID3[];
}

export interface SubsonicResponse {
  status: SubsonicStatus;
  version: string;
  type: string;
  serverVersion: string;
  openSubsonic: boolean;
  error?: APIError;
  user?: User;
  album?: AlbumWithSongsID3;
  albumList2?: AlbumList2;
}

export interface SubsonicJsonEnvelope {
  'subsonic-response': SubsonicResponse;
}

export type AlbumListType =
  | 'alphabeticalByName'
  | 'alphabeticalByArtist'
  | 'newest'
  | 'random';

export interface AlbumList2Params {
  type: AlbumListType;
  size?: number;
  offset?: number;
}

export interface StreamUrlOptions {
  maxBitRate?: number;
  format?: string;
}

export interface AuthConfig {
  username: string;
  password: string;
}

/**
 * Error thrown by typed HeadunitClient methods when the server returns an
 * OpenSubsonic response with `status: "failed"`.
 */
export class SubsonicApiError extends Error {
  readonly code: number;
  readonly subsonicMessage: string;
  readonly response?: SubsonicResponse;

  constructor(code: number, message: string, response?: SubsonicResponse) {
    super(`Subsonic error ${code}: ${message}`);
    this.name = 'SubsonicApiError';
    this.code = code;
    this.subsonicMessage = message;
    this.response = response;
  }
}
