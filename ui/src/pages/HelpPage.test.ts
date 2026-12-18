import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import HelpPage from './HelpPage.vue';
import { openHelp } from '@/platform/external';
import { router as appRouter } from '@/router';

describe('HelpPage & in-app openHelp', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('navigates inside the SPA via openHelp instead of opening the OS browser, and tolerates MouseEvent', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    await openHelp('#acp');
    expect(appRouter.currentRoute.value.path).toBe('/help');
    expect(appRouter.currentRoute.value.hash).toBe('#acp');
    expect(openSpy).not.toHaveBeenCalled();

    // Direct @click="openHelp" passes a MouseEvent — must not become "[object MouseEvent]".
    await openHelp(new MouseEvent('click'));
    expect(appRouter.currentRoute.value.path).toBe('/help');
    expect(appRouter.currentRoute.value.hash).toBe('');

    openSpy.mockRestore();
  });

  it('renders manual sections, filters via search, and navigates sections from the table of contents', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/help', component: HelpPage },
        { path: '/settings', component: { template: '<div />' } },
      ],
    });
    await router.push('/help');
    const wrapper = mount(HelpPage, { global: { plugins: [router] } });
    await flushPromises();

    expect(wrapper.findAll('.help-section').length).toBe(8);
    expect(wrapper.text()).toContain('启动方式');
    expect(wrapper.text()).toContain('ACP 桥（协议层接入）');
    expect(wrapper.text()).toContain('常见问题（FAQ）');

    await wrapper.find('input[type="search"]').setValue('permission-gate');
    const filteredTitles = wrapper.findAll('.help-section h2').map((h) => h.text());
    expect(filteredTitles).toContain('内置插件');
    expect(filteredTitles).toContain('ACP 桥（协议层接入）');
    expect(filteredTitles).not.toContain('启动方式');
    const hits = wrapper.findAll('mark.search-hit');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].text().toLowerCase()).toBe('permission-gate');
    expect(wrapper.text()).toContain('处匹配');
    await wrapper.findAll('button').find((b) => b.text().includes('下一处匹配'))!.trigger('click');
    expect(hits[0].classes()).toContain('is-current');

    await wrapper.find('input[type="search"]').setValue('不存在的关键词xyz');
    expect(wrapper.findAll('.help-section').length).toBe(0);
    expect(wrapper.text()).toContain('未找到「不存在的关键词xyz」相关内容');

    const clearBtn = wrapper.findAll('button').find((b) => b.text().includes('查看全部章节'));
    await clearBtn!.trigger('click');
    expect(wrapper.findAll('.help-section').length).toBe(8);

    const configToc = wrapper.findAll('.toc-item').find((b) => b.text().includes('配置与环境变量'));
    await configToc!.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.hash).toBe('#config');
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();

    wrapper.unmount();
  });

  it('scrolls to a deep-linked section on initial load (/help#acp)', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/help', component: HelpPage }],
    });
    await router.push('/help#acp');
    const wrapper = mount(HelpPage, { global: { plugins: [router] } });
    await flushPromises();

    const acpEl = wrapper.find('[data-section-id="acp"]').element;
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'auto' });
    expect(acpEl).toBeDefined();
    expect(wrapper.find('.toc-item.active').text()).toContain('ACP 桥');

    wrapper.unmount();
  });
});
