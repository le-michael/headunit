import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../App.vue';
import {
  SESSION_STORAGE_KEY,
  createConnectionStore,
} from '../state/connection';
import { createPlayerStore } from '../state/player';
import {
  createFakeFetch,
  createMemoryStorage,
  createTestConnectionStore,
  makeAlbum,
  makeAlbumWithSongs,
  makeChild,
  makeJsonResponse,
  makeSubsonicOkEnvelope,
  makeUser,
  type RecordedRequest,
} from '../test/fixtures';
import {
  createFakeAudioContextCtor,
  createFakeCanvasContext,
  createFakeThreeRendererFactory,
  createFakeVisualizerPlugin,
  createManualRafController,
} from '../test/visualizerFixtures';
import { createVisualizerRegistry } from '../visualizers/registry';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function parseRelativeUrl(rawUrl: string): URL {
  expect(rawUrl.startsWith('/rest/')).toBe(true);
  return new URL(rawUrl, 'http://localhost');
}

function createRoutingFakeFetch(
  overrides: Record<
    string,
    (req: RecordedRequest) => Response | Promise<Response>
  > = {},
) {
  const defaultAlbum = makeAlbum({
    id: 'al_1',
    name: 'Geogaddi',
    artist: 'Boards of Canada',
    songCount: 1,
    duration: 321,
  });
  const defaultTrack = makeChild({
    id: 'tr_1',
    parent: 'al_1',
    albumId: 'al_1',
    title: 'Music Is Math',
    album: 'Geogaddi',
    artist: 'Boards of Canada',
    duration: 321,
  });

  return createFakeFetch((req) => {
    const pathname = parseRelativeUrl(req.url).pathname;
    if (pathname in overrides) {
      return overrides[pathname](req);
    }

    switch (pathname) {
      case '/rest/ping':
        return makeJsonResponse(makeSubsonicOkEnvelope());
      case '/rest/getUser':
        return makeJsonResponse(
          makeSubsonicOkEnvelope({
            user: makeUser({
              username: 'alice',
              adminRole: true,
              streamRole: true,
            }),
          }),
        );
      case '/rest/getAlbumList2':
        return makeJsonResponse(
          makeSubsonicOkEnvelope({
            albumList2: { album: [defaultAlbum] },
          }),
        );
      case '/rest/getAlbum':
        return makeJsonResponse(
          makeSubsonicOkEnvelope({
            album: makeAlbumWithSongs({
              ...defaultAlbum,
              song: [defaultTrack],
            }),
          }),
        );
      default:
        throw new Error(`Unexpected request to ${req.method} ${req.url}`);
    }
  });
}

describe('App', () => {
  it('completes full auth, visualizer collapse, profile modal, logout teardown, and clean re-login lifecycle', async () => {
    const playSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockResolvedValue(undefined);
    const pauseSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'pause')
      .mockImplementation(() => {});
    const loadSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'load')
      .mockImplementation(() => {});

    const raf = createManualRafController();
    const threeFactory = createFakeThreeRendererFactory();
    const storage = createMemoryStorage();
    const fake = createRoutingFakeFetch();
    const connection = createConnectionStore({
      storage,
      fetch: fake.fetch,
    });
    const player = createPlayerStore({ connection });

    const wrapper = mount(App, {
      props: {
        connection,
        player,
        threeRendererFactory: threeFactory.factory,
      },
      attachTo: document.body,
    });

    try {
      await flushPromises();

      // 1. Signed-out App renders ONLY LoginScreen (no library/deck/visualizer behind a modal).
      expect(fake.requests).toHaveLength(0);
      expect(wrapper.find('main.login-stage').exists()).toBe(true);
      expect(wrapper.find('.din-chassis').exists()).toBe(false);
      expect(
        wrapper.find('section[aria-label="Library browser"]').exists(),
      ).toBe(false);
      expect(
        wrapper.find('section[aria-label="Audio transport deck"]').exists(),
      ).toBe(false);
      expect(
        wrapper.find('section[aria-label="Audio visualizer"]').exists(),
      ).toBe(false);

      // 2. Sign in via LoginScreen.
      await wrapper.get('#login-username').setValue('alice');
      await wrapper.get('#login-password').setValue('secret');
      await wrapper.get('form.login-form').trigger('submit');
      await flushPromises();

      expect(connection.isAuthenticated.value).toBe(true);
      expect(storage.getItem(SESSION_STORAGE_KEY)).not.toBeNull();
      expect(wrapper.find('main.login-stage').exists()).toBe(false);
      expect(wrapper.find('.din-chassis').exists()).toBe(true);

      // Authenticated shell shows profile trigger (monogram + username), hero 3D visualizer, library, and deck.
      const profileTrigger = wrapper.get('button.profile-trigger');
      expect(profileTrigger.get('.profile-avatar').text()).toBe('A');
      expect(profileTrigger.get('.profile-trigger-name').text()).toBe('alice');

      const visualizerBay = wrapper.get('.din-visualizer-bay');
      expect(visualizerBay.classes()).not.toContain(
        'din-visualizer-bay--collapsed',
      );
      expect(
        visualizerBay.find('section[aria-label="Audio visualizer"]').exists(),
      ).toBe(true);
      expect(visualizerBay.find('canvas.vis-canvas').exists()).toBe(true);
      expect(threeFactory.callCount).toBe(1);

      expect(
        wrapper.find('section[aria-label="Library browser"]').exists(),
      ).toBe(true);
      expect(wrapper.get('section[aria-label="Library browser"]').text()).toContain(
        'Geogaddi',
      );
      const deck = wrapper.get('section[aria-label="Audio transport deck"]');
      expect(deck.get('.deck-marquee').text()).toBe('Select a track');

      // 3. Open album and click track row to start playback.
      await wrapper
        .get('section[aria-label="Library browser"] button.lib-row-btn')
        .trigger('click');
      await flushPromises();
      await wrapper
        .get('section[aria-label="Album tracklist"] button.lib-row-btn')
        .trigger('click');
      await flushPromises();

      const audioEl = wrapper.get('audio').element as HTMLAudioElement;
      expect(audioEl.hasAttribute('src')).toBe(true);
      expect(parseRelativeUrl(audioEl.getAttribute('src') ?? '').pathname).toBe(
        '/rest/stream',
      );
      expect(playSpy).toHaveBeenCalled();
      expect(loadSpy).toHaveBeenCalled();
      expect(deck.get('.deck-marquee').text()).toBe(
        'Boards of Canada — Music Is Math',
      );

      // 4. Click Hide on visualizer and verify collapsed class.
      const hideBtn = visualizerBay
        .findAll('button')
        .find((btn) => btn.text() === 'Hide')!;
      await hideBtn.trigger('click');
      await flushPromises();

      expect(visualizerBay.classes()).toContain('din-visualizer-bay--collapsed');
      expect(visualizerBay.find('canvas.vis-canvas').exists()).toBe(false);
      expect(threeFactory.createdRenderers[0].disposeCalls).toBe(1);

      // 5. Open UserProfileModal: verify username, :inert on chassis, Escape dismissal + focus restore.
      await profileTrigger.trigger('click');
      await flushPromises();

      const chassisStage = wrapper.get('.din-stage').element;
      expect(chassisStage.hasAttribute('inert')).toBe(true);
      expect(profileTrigger.attributes('aria-expanded')).toBe('true');

      const dialog = wrapper.get('[role="dialog"]');
      expect(dialog.attributes('aria-modal')).toBe('true');
      expect(dialog.get('.profile-username').text()).toBe('alice');
      expect(dialog.get('.profile-avatar--lg').text()).toBe('A');
      expect(document.activeElement).toBe(
        dialog.get('button[aria-label="Close"]').element,
      );

      await dialog.trigger('keydown', { key: 'Escape' });
      await flushPromises();

      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
      expect(chassisStage.hasAttribute('inert')).toBe(false);
      expect(document.activeElement).toBe(profileTrigger.element);

      // Re-open UserProfileModal and dismiss via backdrop click + verify focus restoration.
      await profileTrigger.trigger('click');
      await flushPromises();
      expect(wrapper.find('[role="dialog"]').exists()).toBe(true);
      expect(chassisStage.hasAttribute('inert')).toBe(true);

      // Clicking inside modal does NOT close it; clicking backdrop DOES close it.
      await wrapper.get('.din-modal').trigger('click');
      await flushPromises();
      expect(wrapper.find('[role="dialog"]').exists()).toBe(true);

      await wrapper.get('.din-modal-backdrop').trigger('click');
      await flushPromises();
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
      expect(chassisStage.hasAttribute('inert')).toBe(false);
      expect(document.activeElement).toBe(profileTrigger.element);

      // 6. Re-open UserProfileModal and click Log out -> full teardown & return to LoginScreen.
      await profileTrigger.trigger('click');
      await flushPromises();
      const logoutBtn = wrapper
        .get('[role="dialog"]')
        .findAll('button')
        .find((btn) => btn.text() === 'Log out')!;
      await logoutBtn.trigger('click');
      await flushPromises();

      expect(connection.isAuthenticated.value).toBe(false);
      expect(storage.getItem(SESSION_STORAGE_KEY)).toBeNull();
      expect(player.queue.value).toHaveLength(0);
      expect(player.currentTrack.value).toBeNull();
      expect(player.isPlaying.value).toBe(false);
      expect(audioEl.hasAttribute('src')).toBe(false);
      expect(pauseSpy).toHaveBeenCalled();
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
      expect(wrapper.find('main.login-stage').exists()).toBe(true);
      expect(wrapper.find('.din-chassis').exists()).toBe(false);

      // 7. Sign back in -> visualizerCollapsed was reset, so visualizer renders expanded cleanly.
      await wrapper.get('#login-username').setValue('alice');
      await wrapper.get('#login-password').setValue('secret');
      await wrapper.get('form.login-form').trigger('submit');
      await flushPromises();

      const reopenedBay = wrapper.get('.din-visualizer-bay');
      expect(reopenedBay.classes()).not.toContain(
        'din-visualizer-bay--collapsed',
      );
      expect(reopenedBay.find('canvas.vis-canvas').exists()).toBe(true);
      expect(
        reopenedBay.findAll('button').some((btn) => btn.text() === 'Hide'),
      ).toBe(true);
      expect(threeFactory.callCount).toBe(2);
    } finally {
      wrapper.unmount();
      player.dispose();
      raf.restore();
    }
  });

  it('hydrates directly into authenticated shell from sessionStorage and falls back cleanly without WebGL2', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const canvas2dHandle = createFakeCanvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((
      contextId: string,
    ) =>
      contextId === '2d'
        ? canvas2dHandle.ctx
        : null) as unknown as typeof HTMLCanvasElement.prototype.getContext);

    const raf = createManualRafController();
    const storage = createMemoryStorage({
      [SESSION_STORAGE_KEY]: JSON.stringify({
        username: 'alice',
        password: 'secret',
      }),
    });
    const fake = createRoutingFakeFetch();
    const connection = createConnectionStore({
      storage,
      fetch: fake.fetch,
    });
    const player = createPlayerStore({ connection });

    const wrapper = mount(App, {
      props: { connection, player },
    });

    try {
      await flushPromises();
      expect(raf.flushNextFrame(16)).toBe(true);

      expect(wrapper.find('main.login-stage').exists()).toBe(false);
      expect(wrapper.get('header h1').text()).toBe('Headunit');

      const chassis = wrapper.get('.din-chassis');
      const children = Array.from(chassis.element.children);
      const header = chassis.get('.din-header');
      const visualizer = wrapper.get('section[aria-label="Audio visualizer"]');
      const visualizerBay = visualizer.element.parentElement!;

      expect(children.indexOf(visualizerBay)).toBe(
        children.indexOf(header.element) + 1,
      );

      expect(
        visualizer.find('select[aria-label="Visualizer mode"]').exists(),
      ).toBe(false);
      const canvas = visualizer.get('canvas.vis-canvas');
      expect(canvas.attributes('aria-label')).toBe(
        'Audio visualizer: Liquid Chrome (Idle)',
      );
      expect(canvas.attributes('title')).toBeUndefined();
      expect(canvas.attributes('tabindex')).toBeUndefined();
      expect(canvas.classes()).not.toContain('vis-canvas--interactive');
      expect(canvas2dHandle.calls.length).toBeGreaterThan(0);
      expect(errorSpy).not.toHaveBeenCalled();

      await canvas.trigger('click');
      await flushPromises();
      expect(canvas.attributes('aria-label')).toBe(
        'Audio visualizer: Liquid Chrome (Idle)',
      );
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
      player.dispose();
      raf.restore();
    }
  });

  it('accepts custom visualizerRegistry and wires AudioDeck <audio> into VisualizerPanel for live Web Audio sampling', async () => {
    const audioCtrl = createFakeAudioContextCtor();
    audioCtrl.setFrequencyData([210, 150, 90]);
    audioCtrl.setTimeDomainData([40, 128, 220]);
    vi.stubGlobal('AudioContext', audioCtrl.AudioContextCtor);

    const canvasHandle = createFakeCanvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((
      contextId: string,
    ) =>
      contextId === '2d'
        ? canvasHandle.ctx
        : null) as unknown as typeof HTMLCanvasElement.prototype.getContext);
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});

    const raf = createManualRafController();
    const fake = createRoutingFakeFetch();
    const connection = createTestConnectionStore({ fetch: fake.fetch });
    const player = createPlayerStore({ connection });

    const firstCustom = createFakeVisualizerPlugin({
      id: 'live-probe',
      name: 'Live Probe',
      description: 'Captures live Web Audio frames',
    });
    const secondCustom = createFakeVisualizerPlugin({
      id: 'custom-scope',
      name: 'Custom Scope',
      description: 'Second custom plugin',
    });
    const customRegistry = createVisualizerRegistry([
      firstCustom.plugin,
      secondCustom.plugin,
    ]);

    const wrapper = mount(App, {
      props: {
        connection,
        player,
        visualizerRegistry: customRegistry,
      },
    });

    try {
      await flushPromises();
      const requestsBeforePlay = fake.requests.length;

      const visualizer = wrapper.get('section[aria-label="Audio visualizer"]');
      const select = visualizer.get('select[aria-label="Visualizer mode"]');
      expect(
        select.findAll('option').map((opt) => opt.attributes('value')),
      ).toEqual(['live-probe', 'custom-scope']);

      player.playTrack(
        makeChild({
          id: 'tr_vis_live',
          title: 'Live Signal',
          artist: 'Boards of Canada',
        }),
      );
      await flushPromises();

      expect(raf.flushNextFrame(32)).toBe(true);

      expect(audioCtrl.createMediaElementSourceCalls).toBe(1);
      expect(audioCtrl.connectedToDestination).toBe(true);
      expect(visualizer.findAll('.din-badge')).toHaveLength(0);
      expect(visualizer.get('canvas').attributes('aria-label')).toBe(
        'Audio visualizer: Live Probe (Live)',
      );
      expect(firstCustom.renderedFrames.length).toBeGreaterThanOrEqual(1);

      const lastFrame =
        firstCustom.renderedFrames[firstCustom.renderedFrames.length - 1];
      expect(lastFrame.isPlaying).toBe(true);
      expect(lastFrame.frequencyData.slice(0, 4)).toEqual(
        new Uint8Array([210, 150, 90, 0]),
      );

      // Switching visualizer preset triggers zero extra HTTP calls.
      await select.setValue('custom-scope');
      await flushPromises();
      expect(firstCustom.resetCount).toBe(1);
      expect(fake.requests).toHaveLength(requestsBeforePlay);
    } finally {
      wrapper.unmount();
      player.dispose();
      raf.restore();
    }
  });
});
