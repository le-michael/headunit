import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import App from '../App.vue';

describe('App', () => {
  it('renders the main landmark with the Headunit title and scaffold status', () => {
    const wrapper = mount(App);
    const main = wrapper.find('main');

    expect(main.exists()).toBe(true);
    expect(main.find('h1').text()).toBe('Headunit');
    expect(main.text()).toContain('Web deck scaffold ready.');
  });
});
