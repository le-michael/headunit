export const SUBSONIC_API_VERSION = '1.16.1';
export const SUBSONIC_CLIENT_NAME = 'headunit-web';

export const SUBSONIC_ERROR_CODES = {
  GENERIC: 0,
  MISSING_PARAMETER: 10,
  WRONG_CREDENTIALS: 40,
  UNSUPPORTED_AUTH: 42,
  CONFLICTING_AUTH: 43,
  INVALID_API_KEY: 44,
  NOT_AUTHORIZED: 50,
  NOT_FOUND: 70,
} as const;

export type SubsonicStatus = 'ok' | 'failed';
export type SubsonicFormat = 'json' | 'xml';
export type HttpMethod = 'GET' | 'POST';
export type ProbeHttpMethod = 'GET' | 'POST' | 'HEAD';

export interface APIError {
  code: number;
  message: string;
}

export interface License {
  valid: boolean;
}

export interface OpenSubsonicExtension {
  name: string;
  versions: number[];
}

export interface TokenInfo {
  username: string;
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

export interface ScanStatus {
  scanning: boolean;
  count: number;
  lastScan?: string;
}

export interface Playlists {
  playlist: Record<string, unknown>[];
}

export interface Genres {
  genre: Record<string, unknown>[];
}

export interface Starred2 {
  artist: Record<string, unknown>[];
  album: Record<string, unknown>[];
  song: Record<string, unknown>[];
}

export interface MusicFolder {
  id: number;
  name: string;
}

export interface MusicFolders {
  musicFolder: MusicFolder[];
}

export interface ArtistID3 {
  id: string;
  name: string;
  albumCount: number;
}

export interface IndexID3 {
  name: string;
  artist: ArtistID3[];
}

export interface ArtistsID3 {
  ignoredArticles: string;
  index: IndexID3[];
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

export interface ArtistWithAlbumsID3 extends ArtistID3 {
  album: AlbumID3[];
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

export interface SearchResult3 {
  artist: ArtistID3[];
  album: AlbumID3[];
  song: Child[];
}

export interface SubsonicResponse {
  status: SubsonicStatus;
  version: string;
  type: string;
  serverVersion: string;
  openSubsonic: boolean;
  error?: APIError;
  license?: License;
  openSubsonicExtensions?: OpenSubsonicExtension[];
  tokenInfo?: TokenInfo;
  user?: User;
  scanStatus?: ScanStatus;
  playlists?: Playlists;
  genres?: Genres;
  starred2?: Starred2;
  musicFolders?: MusicFolders;
  artists?: ArtistsID3;
  artist?: ArtistWithAlbumsID3;
  album?: AlbumWithSongsID3;
  albumList2?: AlbumList2;
  song?: Child;
  searchResult3?: SearchResult3;
}

export interface SubsonicJsonEnvelope {
  'subsonic-response': SubsonicResponse;
}

export type AlbumListType =
  | 'alphabeticalByName'
  | 'alphabeticalByArtist'
  | 'newest'
  | 'random'
  | 'recent'
  | 'frequent'
  | 'highest'
  | 'starred'
  | 'byYear'
  | 'byGenre';

export interface AlbumList2Params {
  type: AlbumListType;
  size?: number;
  offset?: number;
}

export interface Search3Params {
  query?: string;
  artistCount?: number;
  artistOffset?: number;
  albumCount?: number;
  albumOffset?: number;
  songCount?: number;
  songOffset?: number;
}

export interface ScrobbleOptions {
  time?: number;
  submission?: boolean;
}

export interface StreamUrlOptions {
  maxBitRate?: number;
  format?: string;
  useViewSuffix?: boolean;
}

export type AuthConfig =
  | { mode: 'apiKey'; apiKey: string }
  | { mode: 'token'; username: string; password: string };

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
