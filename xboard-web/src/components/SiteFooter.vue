<script setup lang="ts">
import { t } from '../locale'
import { BRAND } from '../brand'
import LogoMark from './LogoMark.vue'
</script>

<template>
  <footer class="site-footer">
    <div class="footer-wrap">
      <div class="footer-grid">
        <div class="f-brand-col">
          <div class="f-brand"><span class="f-mark"><LogoMark /></span>Xboard <span class="f-badge">{{ t('增强分支', 'Fork') }}</span></div>
          <p class="f-desc">{{ t('基于程序员 Mars 开源 Xboard 二次开发 · 由 seazt 独立维护的非官方发行版。', 'Derived from open-source Xboard by Mars. Independently maintained by seazt; not an official upstream release.') }}</p>
          <span class="f-license">{{ BRAND.licenseName }} · MIT + NO CLAUDE</span>
        </div>

        <div>
          <h2>{{ t('产品', 'Product') }}</h2>
          <router-link to="/#features">{{ t('产品功能', 'Features') }}</router-link>
          <router-link to="/#iot">{{ t('通信与 MQTT', 'Comm & MQTT') }}</router-link>
          <router-link to="/#ops">{{ t('远程运维', 'Remote operations') }}</router-link>
          <router-link to="/#download">{{ t('下载客户端', 'Download') }}</router-link>
        </div>

        <div>
          <h2>{{ t('资源与支持', 'Resources & support') }}</h2>
          <router-link to="/docs">{{ t('使用文档', 'Documentation') }}</router-link>
          <router-link to="/changelog">{{ t('更新日志', 'Changelog') }}</router-link>
          <router-link to="/releases">{{ t('历史版本', 'Previous releases') }}</router-link>
          <router-link to="/feedback">{{ t('提交问题反馈', 'Send feedback') }}</router-link>
        </div>

        <div>
          <h2>{{ t('开源与联系', 'Open source & contact') }}</h2>
          <a :href="BRAND.github" target="_blank" rel="noopener noreferrer">{{ t('本分支 GitHub 仓库 ↗', 'This fork on GitHub ↗') }}</a>
          <a :href="BRAND.upstreamGithub" target="_blank" rel="noopener noreferrer">{{ t('上游开源项目 (Mars) ↗', 'Upstream project (Mars) ↗') }}</a>
          <a :href="BRAND.licenseUrl" target="_blank" rel="noopener noreferrer">{{ t('MITNC-1.0 许可证全文 ↗', 'MITNC-1.0 license text ↗') }}</a>
          <a :href="BRAND.githubIssues" target="_blank" rel="noopener noreferrer">GitHub Issues ↗</a>
        </div>
      </div>

      <div class="f-bottom">
        <div class="f-copy">
          <p>Copyright © 2026 Xboard {{ t('增强分支维护者', 'fork maintainers') }} · {{ t('上游版权归原作者所有', 'Upstream copyright belongs to the original author') }}</p>
          <p>{{ t('衍生分发需保留版权与许可证文本，并继续遵守 NO CLAUDE 排除条款。', 'Redistributions must preserve license notices and the NO CLAUDE clause.') }}</p>
        </div>
        <a v-if="BRAND.beian" href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer" class="f-beian">{{ BRAND.beian }}</a>
      </div>
    </div>
  </footer>
</template>

<style scoped>
.site-footer { background: #0b1611; border-top: 1px solid rgba(52, 211, 153, 0.14); color: #d6ebe0; padding: 56px 0 28px; }
.footer-wrap { width: min(1200px, calc(100% - 48px)); margin: 0 auto; }
.footer-grid { display: grid; grid-template-columns: 1.7fr 1fr 1fr 1.2fr; gap: 32px; }
.f-brand { display: flex; align-items: center; gap: 10px; font-weight: 800; font-size: 21px; color: #f3fbf6; margin-bottom: 12px; }
.f-mark { width: 30px; height: 30px; border-radius: 8px; background: #10b981; color: #052015; display: grid; place-items: center; }
.f-badge { font-size: 11px; font-weight: 700; color: #6ee7b7; background: rgba(16, 185, 129, 0.13); padding: 2px 7px; border-radius: 999px; }
.f-desc { color: #8fb3a0; font-size: 13px; line-height: 1.7; margin: 0 0 12px; max-width: 330px; }
.f-license { display: inline-block; font-size: 11.5px; color: #6ee7b7; border: 1px solid rgba(52, 211, 153, 0.22); background: rgba(16, 185, 129, 0.08); padding: 3px 9px; border-radius: 6px; }
.site-footer h2 { color: #e6f5ed; font-size: 14px; font-weight: 700; margin: 4px 0 14px; }
.site-footer a { display: block; color: #93b3a1; font-size: 13px; margin: 0 0 10px; transition: color .15s; }
.site-footer a:hover { color: #6ee7b7; }
.f-bottom { margin-top: 40px; padding-top: 20px; border-top: 1px solid rgba(255, 255, 255, 0.08); display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; }
.f-copy p { color: #6f8f7e; font-size: 12px; margin: 0; line-height: 1.8; }
.f-beian { font-size: 12px !important; color: #8fb3a0 !important; margin: 0 !important; }
@media (max-width: 900px) {
  .footer-grid { grid-template-columns: 1fr 1fr; gap: 26px; }
  .f-brand-col { grid-column: 1 / -1; }
}
@media (max-width: 480px) {
  .footer-grid { grid-template-columns: 1fr; gap: 22px; }
}
</style>
