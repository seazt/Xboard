/**
 * 官网品牌与上游归属统一配置。
 * 修改此处即可同步导航、首页、页脚与开源说明里的仓库/许可证/备案信息。
 */
export const BRAND = {
  name: 'Xboard',
  badge: '增强分支',
  badgeEn: 'Enhanced Fork',
  maintainer: 'seazt',
  github: 'https://github.com/seazt/Xboard',
  githubIssues: 'https://github.com/seazt/Xboard/issues',
  licenseUrl: 'https://github.com/seazt/Xboard/blob/master/LICENSE',
  upstreamName: '程序员 Mars / Xboard 项目贡献者',
  upstreamGithub: 'https://github.com/mars-factory/Xboard',
  upstreamSite: 'https://xboard.com.cn',
  licenseName: 'MITNC-1.0',
  fallbackVersion: '1.3.5',
  // 只有在你的域名已完成 ICP 备案时才填入自己的备案号（切勿沿用上游备案号），留空则不展示。
  beian: '',
} as const
