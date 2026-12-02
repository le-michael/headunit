import { describe, expect, it } from 'vitest';
import { createMemoryStorage, makeChild } from '../../test/fixtures';
import { createConnectionStore } from '../connection';
import { createPlayerStore, usePlayer } from '../player';

describe('createPlayerStore initial playback actions', () => {
  it('initializes with an empty queue and default volume 0.85', () => {
    const player = createPlayerStore();

    expect(player.queue.value).toEqual([]);
    expect(player.currentIndex.value).toBe(-1);
    expect(player.currentTrack.value).toBeNull();
    expect(player.hasNext.value).toBe(false);
    expect(player.hasPrev.value).toBe(false);
    expect(player.isPlaying.value).toBe(false);
    expect(player.currentTime.value).toBe(0);
    expect(player.duration.value).toBe(0);
    expect(player.volume.value).toBe(0.85);
    expect(player.muted.value).toBe(false);
    expect(player.streamError.value).toBeNull();
    expect(player.playRequestId.value).toBe(0);
  });

  it('replaces queue and starts playback when playTrack is called', () => {
    const player = createPlayerStore();
    const track1 = makeChild({ id: 'tr_1', title: 'Track 1', duration: 215 });
    const track2 = makeChild({ id: 'tr_2', title: 'Track 2', duration: 180 });

    player.playTrack(track1);
    player.setTime(42);
    player.setStreamError({
      kind: 'network',
      message: 'Transient failure',
      trackId: 'tr_1',
    });

    player.playTrack(track2);

    expect(player.queue.value).toEqual([track2]);
    expect(player.currentIndex.value).toBe(0);
    expect(player.currentTrack.value).toEqual(track2);
    expect(player.currentTime.value).toBe(0);
    expect(player.duration.value).toBe(180);
    expect(player.streamError.value).toBeNull();
    expect(player.isPlaying.value).toBe(true);
    expect(player.playRequestId.value).toBe(2);
  });

  it('loads album tracks, clamps startIndex, and treats empty playAlbum as a no-op', () => {
    const player = createPlayerStore();
    const track1 = makeChild({ id: 'tr_1', duration: 120 });
    const track2 = makeChild({ id: 'tr_2', duration: 240 });

    player.playAlbum([]);
    expect(player.queue.value).toEqual([]);
    expect(player.currentIndex.value).toBe(-1);
    expect(player.isPlaying.value).toBe(false);
    expect(player.playRequestId.value).toBe(0);

    player.playAlbum([track1, track2], 99);
    expect(player.queue.value).toEqual([track1, track2]);
    expect(player.currentIndex.value).toBe(1);
    expect(player.currentTrack.value).toEqual(track2);
    expect(player.duration.value).toBe(240);
    expect(player.isPlaying.value).toBe(true);
    expect(player.playRequestId.value).toBe(1);

    player.playAlbum([track1, track2], -5);
    expect(player.currentIndex.value).toBe(0);
    expect(player.currentTrack.value).toEqual(track1);
    expect(player.duration.value).toBe(120);
    expect(player.playRequestId.value).toBe(2);
  });
});

describe('createPlayerStore queue navigation and mutations', () => {
  it('enqueues tracks on empty queue without auto-playing, and appends without disturbing active track', () => {
    const player = createPlayerStore();
    const track1 = makeChild({ id: 'tr_1', duration: 150 });
    const track2 = makeChild({ id: 'tr_2', duration: 200 });
    const track3 = makeChild({ id: 'tr_3', duration: 250 });

    player.enqueue([]);
    expect(player.queue.value).toEqual([]);
    expect(player.currentIndex.value).toBe(-1);

    player.enqueue(track1);
    expect(player.queue.value).toEqual([track1]);
    expect(player.currentIndex.value).toBe(0);
    expect(player.currentTrack.value).toEqual(track1);
    expect(player.duration.value).toBe(150);
    expect(player.isPlaying.value).toBe(false);
    expect(player.playRequestId.value).toBe(0);

    player.setPlaying(true);
    player.setTime(15);
    player.enqueue([track2, track3]);

    expect(player.queue.value).toEqual([track1, track2, track3]);
    expect(player.currentIndex.value).toBe(0);
    expect(player.currentTime.value).toBe(15);
    expect(player.isPlaying.value).toBe(true);
    expect(player.hasNext.value).toBe(true);
    expect(player.hasPrev.value).toBe(false);
  });

  it('supports selectAt, next, prev, and bounds handling', () => {
    const player = createPlayerStore();
    const track1 = makeChild({ id: 'tr_1', duration: 100 });
    const track2 = makeChild({ id: 'tr_2', duration: 200 });
    const track3 = makeChild({ id: 'tr_3', duration: 300 });

    player.playAlbum([track1, track2, track3], 0);
    expect(player.hasPrev.value).toBe(false);
    expect(player.hasNext.value).toBe(true);

    expect(player.prev()).toBe(false);
    expect(player.currentIndex.value).toBe(0);

    expect(player.next()).toBe(true);
    expect(player.currentIndex.value).toBe(1);
    expect(player.currentTrack.value).toEqual(track2);
    expect(player.hasPrev.value).toBe(true);
    expect(player.hasNext.value).toBe(true);
    expect(player.isPlaying.value).toBe(true);

    player.selectAt(2, false);
    expect(player.currentIndex.value).toBe(2);
    expect(player.currentTrack.value).toEqual(track3);
    expect(player.isPlaying.value).toBe(false);
    expect(player.hasNext.value).toBe(false);

    // Out-of-bounds selectAt is a no-op
    const requestIdBefore = player.playRequestId.value;
    player.selectAt(-1);
    player.selectAt(3);
    expect(player.currentIndex.value).toBe(2);
    expect(player.playRequestId.value).toBe(requestIdBefore);

    // next() at end stops playback and returns false
    player.setPlaying(true);
    expect(player.next()).toBe(false);
    expect(player.currentIndex.value).toBe(2);
    expect(player.isPlaying.value).toBe(false);

    expect(player.prev()).toBe(true);
    expect(player.currentIndex.value).toBe(1);
    expect(player.isPlaying.value).toBe(true);
  });

  it('updates currentIndex and playRequestId accurately when removeAt targets before, at, after, and last item', () => {
    const player = createPlayerStore();
    const track1 = makeChild({ id: 'tr_1', duration: 101 });
    const track2 = makeChild({ id: 'tr_2', duration: 202 });
    const track3 = makeChild({ id: 'tr_3', duration: 303 });
    const track4 = makeChild({ id: 'tr_4', duration: 404 });

    player.playAlbum([track1, track2, track3, track4], 2);
    player.setTime(25);
    const initialReq = player.playRequestId.value;

    // Out-of-bounds removeAt is a no-op
    player.removeAt(-1);
    player.removeAt(4);
    expect(player.queue.value).toHaveLength(4);

    // Remove item after current: currentIndex and currentTime remain undisturbed
    player.removeAt(3);
    expect(player.queue.value).toEqual([track1, track2, track3]);
    expect(player.currentIndex.value).toBe(2);
    expect(player.currentTrack.value).toEqual(track3);
    expect(player.currentTime.value).toBe(25);
    expect(player.playRequestId.value).toBe(initialReq);

    // Remove item before current: currentIndex decrements, playback undisturbed
    player.removeAt(0);
    expect(player.queue.value).toEqual([track2, track3]);
    expect(player.currentIndex.value).toBe(1);
    expect(player.currentTrack.value).toEqual(track3);
    expect(player.currentTime.value).toBe(25);
    expect(player.playRequestId.value).toBe(initialReq);

    // Remove current item while playing: clamps to next available item and increments playRequestId
    player.setStreamError({ kind: 'http', message: 'err', trackId: 'tr_3' });
    player.removeAt(1);
    expect(player.queue.value).toEqual([track2]);
    expect(player.currentIndex.value).toBe(0);
    expect(player.currentTrack.value).toEqual(track2);
    expect(player.currentTime.value).toBe(0);
    expect(player.duration.value).toBe(202);
    expect(player.streamError.value).toBeNull();
    expect(player.playRequestId.value).toBe(initialReq + 1);

    // Remove last remaining item: clears queue
    player.removeAt(0);
    expect(player.queue.value).toEqual([]);
    expect(player.currentIndex.value).toBe(-1);
    expect(player.currentTrack.value).toBeNull();
    expect(player.isPlaying.value).toBe(false);
    expect(player.duration.value).toBe(0);
  });

  it('clears queue state via clearQueue while preserving volume and mute preferences', () => {
    const player = createPlayerStore({ initialVolume: 0.4 });
    const track1 = makeChild({ id: 'tr_1', duration: 180 });

    player.playTrack(track1);
    player.setTime(50);
    player.setMuted(true);
    player.setStreamError({ kind: 'codec', message: 'Unsupported', trackId: 'tr_1' });

    player.clearQueue();

    expect(player.queue.value).toEqual([]);
    expect(player.currentIndex.value).toBe(-1);
    expect(player.currentTrack.value).toBeNull();
    expect(player.isPlaying.value).toBe(false);
    expect(player.currentTime.value).toBe(0);
    expect(player.duration.value).toBe(0);
    expect(player.streamError.value).toBeNull();
    expect(player.volume.value).toBe(0.4);
    expect(player.muted.value).toBe(true);
  });
});

describe('createPlayerStore bounds clamping and disconnect teardown', () => {
  it('clamps volume, time, and duration to valid ranges and ignores setPlaying(true) without a track', () => {
    const player = createPlayerStore({ initialVolume: 2.5 });
    expect(player.volume.value).toBe(1);

    player.setPlaying(true);
    expect(player.isPlaying.value).toBe(false);

    player.setVolume(-0.2);
    expect(player.volume.value).toBe(0);

    player.setVolume(0.65);
    expect(player.volume.value).toBe(0.65);

    player.setVolume(Number.NaN);
    expect(player.volume.value).toBe(0.65);

    player.setTime(-10);
    expect(player.currentTime.value).toBe(0);

    player.setTime(33.5);
    expect(player.currentTime.value).toBe(33.5);

    player.setTime(Number.POSITIVE_INFINITY);
    expect(player.currentTime.value).toBe(33.5);

    player.setDuration(-5);
    expect(player.duration.value).toBe(0);

    player.setDuration(192);
    expect(player.duration.value).toBe(192);

    player.setDuration(Number.NaN);
    expect(player.duration.value).toBe(192);

    player.toggleMute();
    expect(player.muted.value).toBe(true);
    player.toggleMute();
    expect(player.muted.value).toBe(false);
  });

  it('automatically resets playback and queue state when connection disconnects, and stops after dispose()', () => {
    const storage = createMemoryStorage();
    const connection = createConnectionStore({ storage });
    connection.connect({
      serverUrl: 'http://localhost:4533',
      auth: { mode: 'apiKey', apiKey: 'k1' },
    });

    const player = createPlayerStore({ connection, initialVolume: 0.5 });
    const track1 = makeChild({ id: 'tr_1', duration: 180 });
    player.playTrack(track1);
    player.setTime(45);
    player.setMuted(true);
    player.setStreamError({
      kind: 'subsonic',
      code: 70,
      message: 'Subsonic error 70: Not found',
      trackId: 'tr_1',
    });

    connection.disconnect();

    expect(player.queue.value).toEqual([]);
    expect(player.currentIndex.value).toBe(-1);
    expect(player.currentTrack.value).toBeNull();
    expect(player.isPlaying.value).toBe(false);
    expect(player.currentTime.value).toBe(0);
    expect(player.duration.value).toBe(0);
    expect(player.streamError.value).toBeNull();
    // User audio preferences survive disconnect
    expect(player.volume.value).toBe(0.5);
    expect(player.muted.value).toBe(true);

    // After dispose(), disconnect no longer triggers reset on this store
    connection.connect({
      serverUrl: 'http://localhost:4533',
      auth: { mode: 'apiKey', apiKey: 'k1' },
    });
    player.playTrack(track1);
    player.dispose();
    connection.disconnect();

    expect(player.queue.value).toEqual([track1]);
    expect(player.currentIndex.value).toBe(0);
    expect(player.isPlaying.value).toBe(true);
  });
});

describe('usePlayer', () => {
  it('returns the same singleton PlayerStore instance across calls', () => {
    expect(usePlayer()).toBe(usePlayer());
  });
});
