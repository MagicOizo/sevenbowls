import { mount } from '@vue/test-utils';
import { describe, expect, test } from 'vitest';

import SbDishCard from './SbDishCard.vue';

describe('SbDishCard', () => {
  test('says the rating and the children in words', () => {
    const wrapper = mount(SbDishCard, { props: { title: 'Linsensuppe', rating: 4, kids: 3 } });
    expect(wrapper.text()).toContain('Bewertung: 4 von 5');
    expect(wrapper.text()).toContain('Kinder mögen es');
    expect(wrapper.findAll('.is-filled')).toHaveLength(4);
  });

  test('shows a placeholder until the dish has a picture', () => {
    const wrapper = mount(SbDishCard, { props: { title: 'Pfannkuchen' } });
    expect(wrapper.find('img').exists()).toBe(false);
    expect(wrapper.text()).toContain('Noch kein Bild');
  });

  test('is one link, named by the dish, when it leads somewhere', () => {
    const wrapper = mount(SbDishCard, {
      props: { title: 'Linsensuppe', to: '/dishes/d-1' },
      global: { stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
    });
    const links = wrapper.findAll('a');
    expect(links).toHaveLength(1);
    expect(links[0].text()).toBe('Linsensuppe');
  });
});
