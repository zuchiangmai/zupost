import { useCallback, useEffect, useState } from "react";
import type {
  CityCreatorCredit,
  CityMaterialItem,
  CityWorkKind,
} from "../contracts/composer.ts";

export type Locale = "zh-Hans" | "en";

const LOCALE_STORAGE_KEY = "zupost_locale_v1";

export const MESSAGES = {
  "zh-Hans": {
    "app.name": "ZuPost",
    "lang.toggle": "EN",
    "lang.aria": "切换界面语言",
    "city.connected": "已连城邦",
    "city.disconnected": "未连城邦",
    "city.connect": "连接城邦",
    "city.sync": "同步",
    "city.syncing": "同步中…",
    "city.openedLogin": "已打开城邦页面，登录后自动同步。",
    "city.syncedNow": "已同步 {count} 条素材与草稿。",
    "city.needTab": "请先在打开的城邦页面完成登录，再点同步。",
    "city.standaloneHint": "请在 Chrome 加载扩展目录以连接城邦。",
    "city.identityAria": "切换发布账号",
    "city.switchIdentity": "切换账号",
    "city.syncedFoot": "已同步",
    "city.personalSuffix": "个人",
    "city.citySuffix": "城邦",
    "city.localEntitySuffix": "插件主体",
    "city.addEntityBtn": "+ 新建主体",
    "city.newEntityPlaceholder": "输入主体名称，如 4Seas",
    "city.createEntityBtn": "创建",
    "city.deleteEntityAria": "删除插件主体",
    "hub.newPost": "写新内容",
    "hub.myContent": "内容",
    "hub.archiveGroup": "档案馆",
    "hub.navDrafts": "草稿",
    "hub.navPublished": "已发",
    "hub.navAssets": "素材库",
    "hub.settingsGroup": "渠道",
    "hub.navChannels": "渠道",
    "hub.channelsReadyCount": "{ready}/{total}",
    "hub.railChannelsLabel": "已连渠道",
    "ch.pageTitle": "渠道账号",
    "ch.pageSub": "按发布身份管理常用渠道、默认格式与登录账号，本机免密钥复用浏览器登录态",
    "ch.refreshBtn": "刷新状态",
    "ch.connectNewBtn": "+ 添加渠道",
    "ch.modalTitle": "连接新渠道",
    "ch.modalBack": "← 返回全部渠道",
    "ch.connectedTag": "已添加",
    "ch.configureBtn": "设置",
    "ch.doneConfigBtn": "完成",
    "ch.removeBtn": "移除渠道",
    "ch.addNowBtn": "添加渠道",
    "ch.addAndSignInBtn": "添加并去登录 ↗",
    "ch.openHomeBtn": "去主页 ↗",
    "ch.desc.substack": "专栏长文或 Note",
    "ch.desc.x": "文章、帖子或串推",
    "ch.desc.linkedin": "机构主页或个人动态",
    "ch.desc.bsky": "个人或社区主页",
    "ch.desc.threads": "帖子与串推主页",
    "ch.desc.instagram": "图文集主页",
    "ch.desc.medium": "专栏或个人长文",
    "ch.desc.reddit": "社区版块讨论",
    "ch.desc.farcaster": "个人或频道 Cast",
    "ch.enabledHead": "已启用渠道（出现在分发台）",
    "ch.localPrivacyNote": "复用本机浏览器会话 · 零凭据上传",
    "ch.moreHead": "更多可用渠道（启用后加入分发台）",
    "ch.enableBtn": "+ 启用",
    "ch.disableBtn": "移出常用",
    "ch.openLogin": "去登录 ↗",
    "ch.switchAccount": "切号 ↗",
    "ch.statusSignedHandle": "✓ 已登录 @{handle}",
    "ch.statusSigned": "✓ 已登录",
    "ch.statusMismatch": "当前 @{active} · 预期 @{expected}",
    "ch.statusOffline": "浏览器未登录",
    "ch.fieldDefaultFormat": "默认格式",
    "ch.fieldXDraftVia": "存草稿方式",
    "ch.fieldExpectedHandle": "预期账号",
    "ch.expectedPlaceholder": "如 zuchiangmai",
    "ch.fieldSubstackDomain": "专栏域名",
    "ch.substackPlaceholder": "如 zuchiangmai.substack.com",
    "ch.fieldLinkedinActor": "投递身份",
    "ch.linkedinOrg": "机构主页",
    "ch.linkedinPersonal": "个人主页",
    "ch.fieldRedditSub": "常驻版块",
    "ch.redditPlaceholder": "如 r/longevity",
    "ch.xDelegateHint": "管理员可在 X 左下角切到受委派的官方号，无需主号密码即可直填 X 长文章。",
    "dist.openChannels": "渠道设置",
    "dist.skipChannel": "跳过此账号",
    "dist.statusSkippedRun": "已跳过",
    "dist.useCurrentAccount": "仍用当前号填稿",
    "dist.emptyChannelsTitle": "还没有添加发布渠道",
    "dist.emptyChannelsDesc": "点下方按钮添加 X、Substack、LinkedIn 等平台，扩展只连接你明确添加的渠道。",
    "ch.emptyManageTitle": "尚未添加任何渠道",
    "ch.emptyManageDesc": "你还没有为插件连接外部账号。点下方选择平台，通过浏览器直接识别并添加。",
    "ch.browserAccountsTag": "插件独立渠道",
    "ch.scanningBrowser": "正在从浏览器读取已登录的 {name} 账号…",
    "ch.scanBrowserBtn": "重新检测浏览器账号",
    "ch.browserFoundHead": "浏览器中发现的账号（点一下直接添加）",
    "ch.browserEmptyTitle": "未在当前浏览器检测到已登录的 {name} 账号",
    "ch.browserEmptyDesc": "先点下方打开 {name} 完成登录，切回这里点「重新检测」即可自动读取。",
    "ch.kindPrimary": "当前登录",
    "ch.kindDelegated": "委派账号",
    "ch.kindMulti": "已登录账号",
    "ch.kindPublication": "专栏",
    "ch.kindOrg": "机构主页",
    "ch.kindManual": "手动添加",
    "ch.bindBtn": "+ 添加",
    "ch.boundBtn": "已添加",
    "ch.manualToggle": "或手动输入账号名 / 域名",
    "ch.manualAddBtn": "添加此账号",
    "ch.statusAutoSwitch": "分发时自动切到 @{handle}",
    "ch.connectedCountTag": "已连 {count}",
    "ch.fieldDisplayName": "显示名称",
    "ch.displayNamePlaceholder": "如 4Seas",
    "sp.skipChannel": "跳过此账号",
    "sp.switchInX": "切换账号",
    "sp.useCurrentAccount": "仍用当前号",
    "hub.draftsSub": "正在撰写的回顾稿、文章与帖子，点开直接进入写作台",
    "hub.publishedSub": "查外链、补发新平台，可展开核对每篇实际用过的素材",
    "hub.assetsSub": "按活动或日历日期查找城邦档案馆照片、回放、回顾稿与录音",
    "hub.searchDrafts": "搜索草稿…",
    "hub.searchPublished": "搜索已发内容…",
    "hub.searchAssets": "按活动或关键词搜 {count} 条素材…",
    "hub.searchHint": "搜索素材",
    "hub.emptyDrafts": "还没有草稿，点左上角「写新内容」开始。",
    "hub.emptyPublished": "发出内容后，各平台外链与所用素材会自动汇总在这里。",
    "hub.emptyAssets": "当前筛选下暂无素材，可清除筛选查看全部。",
    "hub.emptyAssetsDisconnected": "连接城邦后，照片、回放、回顾稿与录音会自动同步到这里。",
    "hub.fromCity": "云端草稿",
    "hub.fromLocal": "本机草稿",
    "hub.refsCount": "{count} 项素材",
    "hub.noRefs": "未引用素材",
    "hub.draftArticleBadge": "文章",
    "hub.draftShortBadge": "帖子",
    "hub.platformsCount": "{count} 个平台",
    "hub.echoViewsShort": "{views} 浏览",
    "pub.echoHead": "Echo 回声数据",
    "pub.echoViews": "总浏览",
    "pub.echoEng": "总互动",
    "pub.echoReplies": "讨论回复",
    "pub.echoConsensus": "社区讨论焦点",
    "pub.echoPending": "Echo 正在汇总各平台传播与回复数据",
    "cal.unifiedBtn": "日历与活动",
    "studio.postSettings": "文章设置",
    "studio.mediaDrawer": "素材库",
    "studio.settingsTitle": "文章设置",
    "studio.settingsCoverHead": "封面与社交预览图",
    "studio.settingsPickFromMedia": "从素材库选",
    "studio.settingsSummaryHead": "摘要与导语介绍",
    "studio.settingsSummaryHint": "用于 Substack 副标题与社媒分享卡片摘要",
    "studio.settingsSocialPreview": "分享卡片预览",
    "studio.settingsEventHead": "关联活动",
    "studio.settingsEventNone": "不关联特定活动",
    "studio.settingsCreditsHead": "署名与致谢",
    "studio.settingsRefsHead": "本篇引用素材",
    "studio.clickToInsert": "点击直接插入正文",
    "studio.previewBtn": "预览",
    "hub.checkAssets": "核对素材 ({count})",
    "hub.hideAssets": "收起素材",
    "hub.repost": "补发",
    "hub.copyLinks": "复制外链",
    "hub.linksCopied": "已复制 {count} 条外链",
    "hub.usedStripHead": "本篇用到的素材",
    "hub.usedStripHint": "点任意素材预览或引用",
    "hub.openDetail": "查看详情",
    "pub.modalKicker": "已发布内容",
    "pub.platformsHead": "已发布平台外链",
    "pub.materialsHead": "本篇所用素材（{count}）",
    "pub.noMaterials": "本篇未关联城邦档案馆素材",
    "pub.repostBtn": "带素材补发",
    "dist.confirmPublished": "我已发布，继续 →",
    "dist.confirmLast": "我已发布，完成本轮",
    "hub.browseByEvent": "按活动",
    "hub.browseByCalendar": "按日历",
    "hub.allDates": "全部日期",
    "hub.calendarEmpty": "这一天暂无素材",
    "cal.all": "全部",
    "cal.last7d": "近 7 天",
    "cal.thisMonth": "本月",
    "cal.dotHint": "带蓝点日期有城邦素材",
    "cal.searchEvent": "搜索活动名或地点…",
    "cal.allEventsSub": "按时间倒序浏览",
    "hub.catRecaps": "回顾稿",
    "hub.catArticles": "文章",
    "hub.catPhotos": "照片",
    "hub.catDecks": "回放",
    "hub.catAudio": "录音与视频",
    "hub.catNotes": "文本与文件",
    "kind.replay": "回放",
    "kind.recap": "回顾稿",
    "kind.article": "文章",
    "kind.transcript": "逐字稿",
    "kind.photo": "照片",
    "kind.slides": "课件",
    "kind.deck": "回放",
    "kind.audio": "录音",
    "kind.video": "视频",
    "kind.text": "文本",
    "kind.link": "链接",
    "kind.file": "文件",
    "kind.post": "帖子",
    "kind.thread": "串推",
    "role.speaker": "主讲",
    "role.editor": "整理者",
    "role.author": "作者",
    "hub.catAll": "全部",
    "hub.allEvents": "全部活动",
    "hub.pickedCount": "已选 {count} 项素材",
    "hub.clearPick": "清空",
    "hub.writeWithPicked": "带着素材写一篇",
    "hub.deleteDraft": "删除",
    "modal.sourceTitle": "素材来源",
    "modal.eventLabel": "所属活动",
    "modal.dateLabel": "拍摄 / 归档日期",
    "modal.eventLine": "所属活动：{value}",
    "modal.dateLine": "归档日期：{value}",
    "modal.setCover": "设为封面",
    "modal.insertBody": "插入正文",
    "modal.addPick": "加入待选",
    "modal.removePick": "取消勾选",
    "modal.writeNew": "用它写一篇",
    "modal.importRecap": "导入回顾稿",
    "modal.importArticle": "导入文章",
    "modal.importing": "正在导入…",
    "modal.insertQuote": "插入引用",
    "modal.useInPost": "摘入帖子",
    "modal.replayQuotesHead": "时间轴金句与摘录（{count}）",
    "modal.done": "完成",
    "modal.quoteCard": "转金句图卡",
    "modal.excerptTitle": "内容摘录",
    "modal.prevSlide": "‹ 上一页",
    "modal.nextSlide": "下一页 ›",
    "modal.insertSlide": "+ 插此页图",
    "modal.chaptersHead": "章节与逐字稿（{count}）",
    "modal.clipChapter": "+ 摘入",
    "modal.toThread": "转为串推",
    "modal.converting": "提取课件页中…",
    "modal.loadingSlides": "正在载入课件…",
    "modal.deckMeta": "共 {pages} 页 · {chapters} 节",
    "studio.backHub": "← 工作台",
    "studio.insertAsset": "插素材",
    "studio.goDistribute": "去分发 →",
    "studio.backEdit": "← 返回改正文",
    "dist.pasteLink": "请粘贴已发布作品的链接",
    "dist.checkLink": "请检查作品链接和发布账号后重试。",
    "dist.saveLink": "保存链接",
    "dist.articles": "文章平台",
    "dist.independentArticle": "保留封面、标题、引语与高清插图。其他平台的草稿可同时准备，无需等待 Substack 发布。",
    "dist.preparing": "正在准备草稿…",
    "dist.prepareFailed": "草稿准备失败，请检查素材和 Pol 连接。",
    "dist.autoEnable": "以后将此规则的 {lang} 稿件自动填入 {channel} @{handle}",
    "dist.autoActive": "自动填稿至 {channel} @{handle} · {lang}",
    "dist.autoFailed": "无法保存自动填稿设置",
    "dist.reviewReminder": "只写入草稿，发布前请逐一核对。",
    "sp.pickEditions": "前往工作台选择稿件",
    "dist.reviewDraft": "请核对 {name} 的草稿",
    "dist.editionLocked": "已锁定",
    "dist.pickEdition": "选择稿件版本",
    "dist.accountEdition": "{account} 的稿件版本",
    "dist.shareFigures": "段落对应的译稿沿用原稿插图",
    "dist.bindAccount": "请先在 Post 绑定账号或专栏，再写入草稿。",
    "dist.sourceUnavailable": "原稿已更新或不可用，请重新打开并核对最新版本。",
    "dist.editionUnavailable": "所选版本暂不可用，请为这个账号重新选择稿件。",
    "studio.edition": "稿件类型",
    "studio.story": "回顾稿",
    "studio.manuscript": "回顾稿",
    "studio.chooseSpeaker": "请选择对应讲者的稿件。",
    "studio.sourceChanged": "请切回原城邦和账户，再准备草稿。",
    "studio.sourceUnavailable": "当前账户无法打开这份稿件。",
    "pub.pending": "已保存在本地 · 待同步到 Pol",
    "studio.savedStatus": "已保存",
    "studio.savedWithRefs": "已保存 · {count} 条素材",
    "studio.untitled": "未命名稿件",
    "studio.typeArticle": "文章",
    "studio.typeShort": "帖子",
    "studio.typeCarousel": "图集",
    "studio.typeVideo": "短片",
    "studio.readMinutes": "约 {min} 分钟阅读",
    "studio.titlePlaceholder": "输入标题…",
    "studio.leadPlaceholder": "导语或副标题（可选）…",
    "studio.editorPlaceholder": "开始写作，或从右侧素材库点击插入照片、课件与金句…",
    "studio.shortPlaceholder": "写一条帖子或串推正文…",
    "studio.addSegment": "+ 加一条串推",
    "studio.removeSegment": "删除此条",
    "studio.segmentLabel": "第 {n} 帖",
    "studio.coverLabel": "封面图",
    "studio.addCover": "+ 设封面图",
    "studio.removeCover": "移除封面",
    "studio.uploadLocal": "传本地图",
    "studio.uploadVideo": "选短片（15MB 内）",
    "studio.videoV2Hint": "支持 15MB 以内短片直接注入；100MB+ 长视频将在 v2 流式上传支持。",
    "studio.attachedMedia": "已附配图（{count}）",
    "studio.toolH2": "H2",
    "studio.toolH3": "H3",
    "studio.toolBold": "加粗",
    "studio.toolItalic": "斜体",
    "studio.toolQuote": "引用",
    "studio.toolList": "列表",
    "studio.toolOrdered": "编号",
    "studio.toolDivider": "分割线",
    "studio.toolLink": "链接",
    "studio.toolImage": "插图",
    "studio.sourceChip": "已引用 {count} 项城邦素材",
    "studio.toolLinkPrompt": "输入链接地址（https://…）",
    "studio.drawerHint": "按活动或日期查找，点素材弹浮窗看大图并一键插入",
    "studio.prepareDrafts": "正在准备 {count} 个草稿…",
    "dist.pauseFailed": "暂停分发失败，请重试。",
    "dist.paused": "分发已暂停，打开工作台调整并重新准备剩余草稿。",
    "dist.missingVisual": "请为 {name} 至少添加一张图片。",
    "studio.loadExtHint": "请在 Chrome 加载扩展目录后使用自动填草稿。",
    "studio.quoteCardAdded": "已生成 4:5 金句图卡并加入配图。",
    "studio.photoUnavailable": "照片未能载入，请重试。",
    "studio.photoAdded": "已将照片插入当前稿件。",
    "studio.coverUpdated": "已设为文章封面。",
    "studio.recapLoaded": "已导入回顾稿。",
    "studio.articleLoaded": "已导入文章。",
    "studio.recapToThreadLoaded": "已将回顾稿提炼为串推。",
    "studio.chapterClipped": "已摘入当前稿件。",
    "venue.eventDrafts": "活动草稿",
    "venue.articlePill": "文章",
    "venue.recapPill": "回顾稿",
    "venue.slidesCount": "{count} 页课件",
    "venue.photosCount": "{count} 张配图",
    "venue.openInStudio": "编辑",
    "venue.hydratedNotice": "已载入活动草稿。",
    "dist.headerTitle": "分发台",
    "dist.step1Head": "第 1 步 · 先发主文章（自动生成主链）",
    "dist.step1None": "主文章平台（未勾选）",
    "dist.step2Head": "第 2 步 · 自动带链转发",
    "dist.step2Solo": "社媒分发（勾选要发的平台）",
    "dist.clickHint": "点行改文案",
    "dist.fillQueue": "依次填好 {count} 个草稿",
    "dist.xDirect": "插件直连 X 存草稿",
    "dist.xApi": "通过 Pol 存草稿",
    "dist.xConnect": "请先在 Post 绑定这个账号",
    "dist.xOpenPost": "打开 Post",
    "dist.xCreated": "草稿已创建，待核对图文",
    "dist.xUnknown": "保存结果待核对",
    "dist.xReview": "已有草稿，请先核对",
    "dist.xSaving": "正在保存图文…",
    "dist.xFailed": "未能保存",
    "dist.xInspect": "在 X 中查看",
    "dist.xResume": "已确认没有草稿，继续",
    "dist.xCreate": "保存到 {count} 个 X 草稿箱",
    "dist.safeNote": "仅帮你填好各平台草稿，不会擅自点发布",
    "dist.pauseBack": "暂停并返回调整",
    "dist.viewPublished": "查看「已发」外链汇总",
    "dist.previewTitle": "{name} · {format}预览",
    "dist.longSub": "完整长文直接预览与微调，或点左上角返回写作台精修",
    "dist.shortSub": "直接点下方正文即可微调，改完不会影响其他平台",
    "dist.resetDefault": "还原默认",
    "dist.mobileView": "手机视角",
    "dist.foldLine": "手机端「展开全文」折叠线",
    "dist.threadSplit": "共 {n} 帖 · 最长一帖 {chars} / {max} 字",
    "dist.addPhoto": "+ 加图",
    "dist.singleFill": "只填 {name} 这一条 ↗",
    "dist.readySoon": "就绪后可发",
    "dist.signedIn": "已登录",
    "dist.notSignedIn": "浏览器未登录",
    "dist.authOnSend": "首次填稿时询问授权",
    "dist.permDeclined": "需允许访问目标网站才能自动填草稿",
    "dist.accountMismatch": "登错了号（预期 {expected}）",
    "dist.openLogin": "去登录",
    "dist.recheck": "重新检测",
    "dist.redditSub": "目标 Subreddit 版块（必填，如 r/longevity）",
    "dist.substackPub": "Substack 专栏名（可选）",
    "dist.farcasterChannel": "Farcaster 频道（可选，如 /zuzalu）",
    "dist.runStepTag": "第 {cur} / {total} 步 · {name}",
    "dist.runReadyTitle": "已为你填好 {name} 草稿，请确认发布",
    "dist.runFillingTitle": "正在打开并填充 {name} 草稿…",
    "dist.saveInterrupted": "{name} 上次保存时中断。请先检查这篇长文，再切换 X 账号。",
    "dist.runWaitTitle": "等待 {source} 发布后自动带上原文链",
    "dist.runStoppedTitle": "{name} 填充已暂停",
    "dist.runReadyDesc": "切到刚打开的 {name} 标签页，确认无误后点发布。",
    "dist.focusTab": "切到 {name} 标签页 ↗",
    "dist.retryChannel": "重试 {name}",
    "dist.copyFallback": "复制富文本，去编辑器粘贴",
    "dist.pasteHint": "把光标放进正文后粘贴。扩展只填草稿，不会替你点发布。",
    "dist.copyFailed": "复制失败，请在写作台手动复制正文。",
    "dist.doneKicker": "本轮分发已完成",
    "dist.doneTitle": "已在 {count} 个平台发布",
    "dist.doneDesc": "外链已归档至工作台「已发」。",
    "dist.doneAssetsHead": "本篇用到的 {count} 条素材",
    "dist.goAssets": "返回素材库 →",
    "dist.copyAllLinks": "复制全部外链",
    "dist.statusDone": "已发布 ↗",
    "dist.statusReady": "草稿已备好",
    "dist.statusRunning": "正在填充 {done}/{total}",
    "dist.statusWaiting": "等主文发布后自动带链",
    "dist.statusWaitAccount": "正在等 {account} 完成",
    "dist.waitForSave": "请先在侧栏检查 {account} 未保存的长文。",
    "dist.otherDraft": "正在处理 {account} 的另一篇稿件 · {done}/{total}",
    "dist.checkingSave": "正在重新打开并核对 X 长文…",
    "dist.savedArticle": "X 草稿已保存",
    "dist.savedArticleTitle": "已保存到 {name} 草稿箱",
    "dist.savedArticleCount": "已保存到 X · {count}/{total}",
    "dist.statusQueued": "排队中",
    "dist.tabClosed": "标签页已关闭，重试会打开新的标签页。",
    "dist.delegatedCheck": "正在核对委派账号…",
    "dist.delegatedRetry": "请在 X 切换到 {account}，从站内「文章」查看草稿后再重试。",
    "dist.runQueuedTitle": "{name} 排队中",
    "dist.statusStopped": "已暂停 · 可重试",
    "dist.statusSkipped": "本次未选",
    "suggest.accept": "接受",
    "suggest.dismiss": "忽略",
    "suggest.btn": "建议",
    "suggest.loading": "生成中…",
    "suggest.readyCount": "已生成 {count} 条修改与配图建议",
    "suggest.noneNew": "当前内容已很紧凑，暂无新建议",
    "dist.scheduleAccounts": "仅为以下账号定时发送 · {accounts}",
    "dist.removePhotos": "请减少 {name} 的配图数量。",
    "dist.shorten": "请缩短 {name} 的文案。",
    "dist.missingAccount": "请在渠道设置中选择有效的 X 账号。",
    "dist.photoCount": "{count} 张图片",
    "dist.scheduleToggle": "服务端定时…",
    "dist.scheduleSubmit": "确认定时（{count}）",
    "dist.scheduling": "提交中…",
    "dist.scheduleCancel": "收起",
    "dist.scheduledOk": "已加入城邦服务端定时队列（{count} 个账号）",
    "dist.scheduleFutureErr": "请选择未来的发送时间",
    "sp.review": "核对",
    "sp.published": "已发布",
    "sp.skipped": "已跳过",
    "sp.opening": "打开中…",
    "sp.needsReview": "需检查",
    "sp.filled": "已填入，待手动核对",
    "sp.readyCount": "可核对 {count}/{total}",
    "sp.sentCount": "已发布 {count}/{total}",
    "sp.skippedCount": "已跳过 {count}",
    "sp.more": "更多",
    "sp.copy": "复制草稿",
    "sp.manage": "管理任务",
    "sp.endWarning": "结束任务会关闭草稿标签页。",
    "sp.skipWarning": "跳过可能会关闭此草稿标签页。",
    "sp.checking": "正在核对草稿…",
    "sp.loading": "载入中…",
    "sp.offline": "网络已断开",
    "sp.blocked": "请先检查 {account}。",
    "sp.syncError": "暂时无法更新草稿。",
    "sp.blockedSave": "保存未确认",
    "sp.openStudio": "打开工作台",
    "sp.openWorkspace": "打开工作台",
    "sp.channelsBtn": "渠道",
    "sp.channelsBack": "← 返回",
    "sp.channelsTitle": "发布渠道",
    "sp.channelsAdd": "+ 添加渠道",
    "sp.channelsSourceCity": "城邦",
    "sp.channelsSourceBrowser": "插件",
    "sp.channelsCustomize": "自定义",
    "sp.channelsReset": "恢复默认",
    "sp.channelsSave": "保存渠道",
    "sp.channelsCancel": "取消",
    "sp.channelsDetect": "检测浏览器账号",
    "sp.channelsScanning": "检测中…",
    "sp.channelsFormat": "渠道格式",
    "sp.channelsEntity": "归属主体",
    "sp.channelsSubtarget": "专栏 / 版块 / 主页",
    "sp.channelsSubtargetHint": "Substack 子域名、LinkedIn URL/URN 或 r/版块",
    "sp.channelsSaved": "已保存渠道设置。",
    "sp.scopeAll": "全部账号",
    "sp.scopeAria": "切换账号范围",
    "sp.cityAria": "切换城邦",
    "sp.cityAdd": "+ 添加城邦",
    "sp.cityPlaceholder": "输入域名，如 city.example.org",
    "sp.cityInvalid": "请输入有效的 https 域名。",
    "sp.cityTrustTitle": "授权访问 {host}",
    "sp.cityTrustDesc": "允许 ZuPost 连接此城邦的 /post 工作台。",
    "sp.cityTrustAllow": "允许 {host}",
    "sp.cityTrustCancel": "取消",
    "sp.cityTrustDenied": "未授予 {host} 访问权限。",
    "sp.batchHead": "批量队列（{count}）",
    "sp.batchStart": "开始队列（{count}）",
    "sp.batchGrantStart": "授权并开始（{count}）",
    "sp.batchClear": "清空",
    "sp.batchRecapRule": "回顾稿 · X 仅发长文章",
    "sp.batchQueued": "已加入队列：{count} 篇",
    "sp.batchDone": "已启动 {count} 篇备稿任务。",
    "sp.openTab": "核对 {name} 草稿",
    "sp.syncedMeta": "查看作品 ↗",
    "sp.retry": "重试",
    "sp.endRun": "结束任务",
    "sp.copied": "已复制",
    "sp.emptyQueue": "暂无备稿任务",
    "sp.quickHead": "选择稿件",
    "sp.fromPost": "Post · 备稿",
    "sp.linkDraft": "关联当前草稿",
    "sp.updateDrafts": "仅更新原稿（{count}）",
    "sp.chooseOriginals": "在 X 打开各账号的原稿，逐一关联。只更新原编号。",
    "sp.originalOnly": "仅更新原稿",
    "sp.chooseTab": "选择当前窗口的 X 原稿编号",
    "sp.cancelChoice": "取消",
    "sp.missingLink": "请在 X 打开此账号已保存的纯文字草稿。",
    "sp.newInstead": "另建新稿",
    "sp.updateInstead": "使用已有草稿",
    "sp.existingDrafts": "请切换到对应的 X 账号，按编号核对原稿。",
    "sp.closedDraft": "已填入，标签页已关闭。请到平台草稿箱核对。",
    "sp.checkLocks": "账号或稿件已变更，请返回 Post 核对。",
    "sp.waitingForReview": "等待核对",
    "sp.readFailed": "未能重新读取草稿，请打开原稿重试。",
    "sp.quickPrepare": "开始备稿（{count}）",
    "sp.quickChannelsEmpty": "先添加至少一个发布渠道。",
    "sp.quickSetupChannels": "添加发布渠道",
    "sp.auditSummary": "{chars} 字 · {images} 张图",
    "sp.recheckTab": "刷新预览",
  },
  en: {
    "app.name": "ZuPost",
    "lang.toggle": "中文",
    "lang.aria": "Switch language",
    "city.connected": "Connected",
    "city.disconnected": "Offline",
    "city.connect": "Connect City",
    "city.sync": "Sync",
    "city.syncing": "Syncing…",
    "city.openedLogin": "Opened city page — syncing automatically once signed in.",
    "city.syncedNow": "Synced {count} materials and drafts.",
    "city.needTab": "Sign in on your city page first, then click Sync.",
    "city.standaloneHint": "Load the unpacked extension in Chrome to connect your city.",
    "city.identityAria": "Switch account",
    "city.switchIdentity": "Switch Account",
    "city.syncedFoot": "Synced",
    "city.personalSuffix": "Personal",
    "city.citySuffix": "City",
    "city.localEntitySuffix": "Local",
    "city.addEntityBtn": "+ New Brand / Space",
    "city.newEntityPlaceholder": "Name, e.g. 4Seas",
    "city.createEntityBtn": "Create",
    "city.deleteEntityAria": "Delete local brand",
    "hub.newPost": "New Post",
    "hub.myContent": "Content",
    "hub.archiveGroup": "Archive",
    "hub.navDrafts": "Drafts",
    "hub.navPublished": "Published",
    "hub.navAssets": "Media Library",
    "hub.settingsGroup": "Channels",
    "hub.navChannels": "Channels",
    "hub.channelsReadyCount": "{ready}/{total}",
    "hub.railChannelsLabel": "Channels",
    "ch.pageTitle": "Channels",
    "ch.pageSub": "Manage enabled channels, default formats, and expected accounts per identity using your browser sessions",
    "ch.refreshBtn": "Refresh",
    "ch.connectNewBtn": "+ Connect Channel",
    "ch.modalTitle": "Connect a New Channel",
    "ch.modalBack": "← All Channels",
    "ch.connectedTag": "Connected",
    "ch.configureBtn": "Settings",
    "ch.doneConfigBtn": "Done",
    "ch.removeBtn": "Remove",
    "ch.addNowBtn": "Add Channel",
    "ch.addAndSignInBtn": "Add & Sign In ↗",
    "ch.openHomeBtn": "Open ↗",
    "ch.desc.substack": "Newsletter or Note",
    "ch.desc.x": "Article, Post, or Thread",
    "ch.desc.linkedin": "Page or Profile",
    "ch.desc.bsky": "Profile",
    "ch.desc.threads": "Profile",
    "ch.desc.instagram": "Creator or Business",
    "ch.desc.medium": "Publication or Profile",
    "ch.desc.reddit": "Community",
    "ch.desc.farcaster": "Profile or Channel",
    "ch.enabledHead": "Enabled Channels (Shown in Distribute)",
    "ch.localPrivacyNote": "Reuses local browser sessions · Zero credentials uploaded",
    "ch.moreHead": "More Channels (Enable to Show in Distribute)",
    "ch.enableBtn": "+ Enable",
    "ch.disableBtn": "Hide",
    "ch.openLogin": "Sign In ↗",
    "ch.switchAccount": "Switch ↗",
    "ch.statusSignedHandle": "✓ Signed in as @{handle}",
    "ch.statusSigned": "✓ Signed in",
    "ch.statusMismatch": "Active @{active} · Expected @{expected}",
    "ch.statusOffline": "Not signed in",
    "ch.fieldDefaultFormat": "Default format",
    "ch.fieldXDraftVia": "Draft route",
    "ch.fieldExpectedHandle": "Expected handle",
    "ch.expectedPlaceholder": "e.g. zuchiangmai",
    "ch.fieldSubstackDomain": "Publication",
    "ch.substackPlaceholder": "e.g. zuchiangmai.substack.com",
    "ch.fieldLinkedinActor": "Post as",
    "ch.linkedinOrg": "Organization Page",
    "ch.linkedinPersonal": "Personal Profile",
    "ch.fieldRedditSub": "Default subreddit",
    "ch.redditPlaceholder": "e.g. r/longevity",
    "ch.xDelegateHint": "Admins can switch to the delegated official account in X’s bottom-left menu to fill X Articles without sharing the owner’s password.",
    "dist.openChannels": "Channels",
    "dist.skipChannel": "Skip Account",
    "dist.statusSkippedRun": "Skipped",
    "dist.useCurrentAccount": "Fill as Current Account",
    "dist.emptyChannelsTitle": "No channels added yet",
    "dist.emptyChannelsDesc": "Add X, Substack, LinkedIn, or other platforms below. ZuPost only connects channels you explicitly add.",
    "ch.emptyManageTitle": "No channels connected yet",
    "ch.emptyManageDesc": "Connect accounts directly from your browser sessions below — independent from city Post settings.",
    "ch.browserAccountsTag": "Extension Channels",
    "ch.scanningBrowser": "Scanning signed-in {name} accounts in your browser…",
    "ch.scanBrowserBtn": "Rescan Browser",
    "ch.browserFoundHead": "Accounts detected in your browser",
    "ch.browserEmptyTitle": "No signed-in {name} account detected",
    "ch.browserEmptyDesc": "Open {name} to sign in, then return here and click Rescan Browser.",
    "ch.kindPrimary": "Active",
    "ch.kindDelegated": "Delegated",
    "ch.kindMulti": "Signed in",
    "ch.kindPublication": "Publication",
    "ch.kindOrg": "Organization",
    "ch.kindManual": "Manual",
    "ch.bindBtn": "+ Add",
    "ch.boundBtn": "Added",
    "ch.manualToggle": "Or enter handle / domain manually",
    "ch.manualAddBtn": "Add Account",
    "ch.statusAutoSwitch": "Auto-switches to @{handle}",
    "ch.connectedCountTag": "{count} linked",
    "ch.fieldDisplayName": "Display name",
    "ch.displayNamePlaceholder": "e.g. 4Seas",
    "sp.skipChannel": "Skip Account",
    "sp.switchInX": "Switch Account",
    "sp.useCurrentAccount": "Use Current",
    "hub.draftsSub": "Recaps, articles, and posts in progress",
    "hub.publishedSub": "External links, reposting, and exact media used in each post",
    "hub.assetsSub": "Browse city archive photos, replays, recaps, and audio by event or date",
    "hub.searchDrafts": "Search drafts…",
    "hub.searchPublished": "Search published posts…",
    "hub.searchAssets": "Search {count} archive items…",
    "hub.searchHint": "Search media",
    "hub.emptyDrafts": "No drafts yet — click New Post above to start writing.",
    "hub.emptyPublished": "Published links and referenced media appear here automatically.",
    "hub.emptyAssets": "No items match this filter — clear filter to view all.",
    "hub.emptyAssetsDisconnected": "Connect your city to sync photos, replays, recaps, and audio.",
    "hub.fromCity": "Cloud Draft",
    "hub.fromLocal": "Local Draft",
    "hub.refsCount": "{count} media",
    "hub.noRefs": "No media linked",
    "hub.draftArticleBadge": "Article",
    "hub.draftShortBadge": "Post",
    "hub.platformsCount": "{count} platforms",
    "hub.echoViewsShort": "{views} views",
    "pub.echoHead": "Echo Analytics",
    "pub.echoViews": "Views",
    "pub.echoEng": "Interactions",
    "pub.echoReplies": "Replies",
    "pub.echoConsensus": "Discussion Highlights",
    "pub.echoPending": "Echo is collecting cross-platform reach and replies",
    "cal.unifiedBtn": "Calendar & Events",
    "studio.postSettings": "Settings",
    "studio.mediaDrawer": "Media",
    "studio.settingsTitle": "Post Settings",
    "studio.settingsCoverHead": "Cover & Social Preview",
    "studio.settingsPickFromMedia": "From Media",
    "studio.settingsSummaryHead": "Subtitle & Lead",
    "studio.settingsSummaryHint": "Shown in Substack subtitle and social share cards",
    "studio.settingsSocialPreview": "Social Card Preview",
    "studio.settingsEventHead": "Linked Event",
    "studio.settingsEventNone": "None",
    "studio.settingsCreditsHead": "Credits",
    "studio.settingsRefsHead": "Referenced Media",
    "studio.clickToInsert": "Click to insert",
    "studio.previewBtn": "Preview",
    "hub.checkAssets": "Media ({count})",
    "hub.hideAssets": "Hide Media",
    "hub.repost": "Repost",
    "hub.copyLinks": "Copy Links",
    "hub.linksCopied": "Copied {count} links",
    "hub.usedStripHead": "Media used in this post",
    "hub.usedStripHint": "Click any item to view or reuse",
    "hub.openDetail": "Details",
    "pub.modalKicker": "Published Post",
    "pub.platformsHead": "Published Links",
    "pub.materialsHead": "Media Used ({count})",
    "pub.noMaterials": "No city archive media linked to this post",
    "pub.repostBtn": "Repost with Media",
    "dist.confirmPublished": "Published, Next →",
    "dist.confirmLast": "Published, Finish",
    "hub.browseByEvent": "By Event",
    "hub.browseByCalendar": "By Calendar",
    "hub.allDates": "All Dates",
    "hub.calendarEmpty": "No archive items on this date",
    "cal.all": "All",
    "cal.last7d": "Last 7 Days",
    "cal.thisMonth": "This Month",
    "cal.dotHint": "Blue dots mark dates with archive items",
    "cal.searchEvent": "Search events or places…",
    "cal.allEventsSub": "Browse newest first",
    "hub.catRecaps": "Recaps",
    "hub.catArticles": "Articles",
    "hub.catPhotos": "Photos",
    "hub.catDecks": "Replays",
    "hub.catAudio": "Audio & Video",
    "hub.catNotes": "Text & Files",
    "kind.replay": "Replay",
    "kind.recap": "Recap",
    "kind.article": "Article",
    "kind.transcript": "Transcript",
    "kind.photo": "Photo",
    "kind.slides": "Slides",
    "kind.deck": "Replay",
    "kind.audio": "Audio",
    "kind.video": "Video",
    "kind.text": "Text",
    "kind.link": "Link",
    "kind.file": "File",
    "kind.post": "Post",
    "kind.thread": "Thread",
    "role.speaker": "Speaker",
    "role.editor": "Editor",
    "role.author": "Author",
    "hub.catAll": "All",
    "hub.allEvents": "All Events",
    "hub.pickedCount": "{count} selected",
    "hub.clearPick": "Clear",
    "hub.writeWithPicked": "Write with Selected",
    "hub.deleteDraft": "Delete",
    "modal.sourceTitle": "Archive Source",
    "modal.eventLabel": "Event",
    "modal.dateLabel": "Date",
    "modal.eventLine": "Event: {value}",
    "modal.dateLine": "Date: {value}",
    "modal.setCover": "Set Cover",
    "modal.insertBody": "Insert in Post",
    "modal.addPick": "Select",
    "modal.removePick": "Deselect",
    "modal.writeNew": "Write with This",
    "modal.importRecap": "Import Recap",
    "modal.importArticle": "Import Article",
    "modal.importing": "Importing…",
    "modal.insertQuote": "Insert Quote",
    "modal.useInPost": "Use in Post",
    "modal.replayQuotesHead": "Timestamped Quotes ({count})",
    "modal.done": "Done",
    "modal.quoteCard": "Make Quote Card",
    "modal.excerptTitle": "Excerpt",
    "modal.prevSlide": "‹ Prev",
    "modal.nextSlide": "Next ›",
    "modal.insertSlide": "+ Insert Slide",
    "modal.chaptersHead": "Chapters & Transcript ({count})",
    "modal.clipChapter": "+ Clip",
    "modal.toThread": "To Thread",
    "modal.converting": "Extracting Slides…",
    "modal.loadingSlides": "Loading slides…",
    "modal.deckMeta": "{pages} slides · {chapters} sections",
    "studio.backHub": "← Workspace",
    "studio.insertAsset": "Insert Media",
    "studio.goDistribute": "Distribute →",
    "studio.backEdit": "← Edit Post",
    "dist.pasteLink": "Paste the link to the published post",
    "dist.checkLink": "Check the post link and publishing account, then try again.",
    "dist.saveLink": "Save Link",
    "dist.independentArticle": "Keeps the cover, title, quotes and full-size images. Other drafts can be prepared before you publish on Substack.",
    "dist.articles": "Article Channels",
    "dist.preparing": "Preparing drafts…",
    "dist.prepareFailed": "Unable to prepare drafts. Check source media and your Pol connection.",
    "dist.autoEnable": "Autofill future {lang} drafts from this rule on {channel} @{handle}",
    "dist.autoActive": "Autofill on {channel} @{handle} · {lang}",
    "dist.autoFailed": "Couldn’t save autofill settings.",
    "dist.reviewReminder": "Saves drafts only. Review each account before publishing.",
    "sp.pickEditions": "Choose versions in Studio",
    "dist.reviewDraft": "Review the draft for {name}",
    "dist.editionLocked": "Locked",
    "dist.pickEdition": "Choose a version",
    "dist.accountEdition": "Version for {account}",
    "dist.shareFigures": "Reuse images in matching translations",
    "dist.bindAccount": "Connect an account or publication in Post to save a draft.",
    "dist.sourceUnavailable": "The original has changed or is unavailable. Reopen it to check the latest version.",
    "dist.editionUnavailable": "The selected version is unavailable. Choose another version for this account.",
    "studio.edition": "Edition",
    "studio.story": "Recap",
    "studio.manuscript": "Recap",
    "studio.chooseSpeaker": "Select the speaker’s draft to continue.",
    "studio.sourceChanged": "Reconnect the original city and account before preparing drafts.",
    "studio.sourceUnavailable": "This draft isn’t available for the current account.",
    "pub.pending": "Saved locally · Waiting for Pol",
    "studio.savedStatus": "Saved",
    "studio.savedWithRefs": "Saved · {count} media",
    "studio.untitled": "Untitled Post",
    "studio.typeArticle": "Article",
    "studio.typeShort": "Post",
    "studio.typeCarousel": "Photos",
    "studio.typeVideo": "Clip",
    "studio.readMinutes": "{min} min read",
    "studio.titlePlaceholder": "Title…",
    "studio.leadPlaceholder": "Subtitle or lead (optional)…",
    "studio.editorPlaceholder": "Start writing, or click items in the right Media panel to insert…",
    "studio.shortPlaceholder": "Write a post or thread segment…",
    "studio.addSegment": "+ Add Thread Post",
    "studio.removeSegment": "Remove",
    "studio.segmentLabel": "Post {n}",
    "studio.coverLabel": "Cover",
    "studio.addCover": "+ Add Cover",
    "studio.removeCover": "Remove Cover",
    "studio.uploadLocal": "Upload Image",
    "studio.uploadVideo": "Choose Clip (<=15MB)",
    "studio.videoV2Hint": "Clips under 15MB inject directly; 100MB+ streaming arrives in v2.",
    "studio.attachedMedia": "Attached Media ({count})",
    "studio.toolH2": "H2",
    "studio.toolH3": "H3",
    "studio.toolBold": "Bold",
    "studio.toolItalic": "Italic",
    "studio.toolQuote": "Quote",
    "studio.toolList": "List",
    "studio.toolOrdered": "Numbered",
    "studio.toolDivider": "Divider",
    "studio.toolLink": "Link",
    "studio.toolImage": "Image",
    "studio.sourceChip": "From Archive ({count})",
    "studio.toolLinkPrompt": "Enter URL (https://…)",
    "studio.drawerHint": "Browse by event or date — click any item to inspect & insert",
    "studio.prepareDrafts": "Preparing {count} drafts…",
    "dist.pauseFailed": "Could not pause distribution. Try again.",
    "dist.paused": "Paused. Open Studio to adjust and prepare the remaining drafts.",
    "dist.missingVisual": "Add at least one image for {name}.",
    "studio.loadExtHint": "Load the unpacked extension in Chrome to fill channel drafts.",
    "studio.quoteCardAdded": "Generated 4:5 Quote Card and attached to media.",
    "studio.photoUnavailable": "Couldn’t load the photo. Try again.",
    "studio.photoAdded": "Added photo to current post.",
    "studio.coverUpdated": "Set as article cover.",
    "studio.recapLoaded": "Imported Recap.",
    "studio.articleLoaded": "Imported Article.",
    "studio.recapToThreadLoaded": "Distilled Recap into thread.",
    "studio.chapterClipped": "Clipped section into draft.",
    "venue.eventDrafts": "Event Drafts",
    "venue.articlePill": "Article",
    "venue.recapPill": "Recap",
    "venue.slidesCount": "{count} slides",
    "venue.photosCount": "{count} photos",
    "venue.openInStudio": "Edit",
    "venue.hydratedNotice": "Loaded event draft.",
    "dist.headerTitle": "Distribute",
    "dist.step1Head": "Step 1 · Primary Article (Canonical Link)",
    "dist.step1None": "Primary Article (Unchecked)",
    "dist.step2Head": "Step 2 · Social Channels (Auto-Linked)",
    "dist.step2Solo": "Social Channels (Select Targets)",
    "dist.clickHint": "Click row to edit",
    "dist.fillQueue": "Fill {count} Drafts in Order",
    "dist.xDirect": "Save directly in X",
    "dist.xApi": "Save via Post",
    "dist.xConnect": "Connect this account in Post",
    "dist.xOpenPost": "Open Post",
    "dist.xCreated": "Draft created. Review text and images.",
    "dist.xUnknown": "Check whether X saved this draft.",
    "dist.xReview": "Check the existing draft.",
    "dist.xSaving": "Saving article…",
    "dist.xFailed": "Couldn’t save",
    "dist.xInspect": "View on X",
    "dist.xResume": "I checked. Resume missing draft",
    "dist.xCreate": "Save to {count} X Accounts",
    "dist.safeNote": "Fills drafts only — never clicks Publish automatically",
    "dist.pauseBack": "Pause & Adjust",
    "dist.viewPublished": "View Published Links",
    "dist.previewTitle": "{name} · {format}",
    "dist.longSub": "Full long-form preview — edit inline or return to the calm editor",
    "dist.shortSub": "Edit copy directly inside the card without altering other channels",
    "dist.resetDefault": "Reset",
    "dist.mobileView": "Mobile preview",
    "dist.foldLine": "Mobile “See more” fold line",
    "dist.threadSplit": "{n} posts · longest post {chars} / {max} chars",
    "dist.addPhoto": "+ Photo",
    "dist.singleFill": "Fill {name} Only ↗",
    "dist.readySoon": "Sign in to enable",
    "dist.signedIn": "Signed in",
    "dist.notSignedIn": "Not signed in",
    "dist.authOnSend": "Authorizes on first fill",
    "dist.permDeclined": "Allow site access to fill drafts automatically",
    "dist.accountMismatch": "Wrong account (expected {expected})",
    "dist.openLogin": "Sign In",
    "dist.recheck": "Recheck",
    "dist.redditSub": "Target subreddit (required, e.g. r/longevity)",
    "dist.substackPub": "Substack publication (optional)",
    "dist.farcasterChannel": "Farcaster channel (optional, e.g. /zuzalu)",
    "dist.runStepTag": "Step {cur} / {total} · {name}",
    "dist.runReadyTitle": "{name} draft is ready to publish",
    "dist.runFillingTitle": "Opening and filling {name} draft…",
    "dist.saveInterrupted": "Saving {name} was interrupted. Check the article before switching X accounts.",
    "dist.runWaitTitle": "Waiting for {source} canonical link",
    "dist.runStoppedTitle": "{name} paused",
    "dist.runReadyDesc": "Switch to the open {name} tab, review, and click Publish.",
    "dist.focusTab": "Open {name} Tab ↗",
    "dist.retryChannel": "Retry {name}",
    "dist.copyFallback": "Copy Rich Text to Paste",
    "dist.pasteHint": "Click the body, then paste. ZuPost only fills the draft and never clicks Publish.",
    "dist.copyFailed": "Couldn’t copy. Copy the article from the editor instead.",
    "dist.doneKicker": "Distribution Complete",
    "dist.doneTitle": "Published on {count} channels",
    "dist.doneDesc": "Links saved to Published in your workspace.",
    "dist.doneAssetsHead": "{count} media items used",
    "dist.goAssets": "Back to Media Library →",
    "dist.copyAllLinks": "Copy All Links",
    "dist.statusDone": "Published ↗",
    "dist.statusReady": "Draft ready",
    "dist.statusRunning": "Filling {done}/{total}",
    "dist.statusWaiting": "Waiting on primary link",
    "dist.statusWaitAccount": "Waiting for {account}",
    "dist.waitForSave": "Check the unsaved article for {account} in the side panel.",
    "dist.otherDraft": "Another draft for {account} · {done}/{total}",
    "dist.checkingSave": "Checking the saved article in X…",
    "dist.savedArticle": "Saved in X",
    "dist.savedArticleTitle": "Saved to {name}",
    "dist.savedArticleCount": "Saved in X · {count}/{total}",
    "dist.statusQueued": "Queued",
    "dist.tabClosed": "The tab was closed. Retry opens a new one.",
    "dist.delegatedCheck": "Checking the delegated account…",
    "dist.delegatedRetry": "Switch to {account} in X. Open Articles from the menu and check Drafts before retrying.",
    "dist.runQueuedTitle": "{name} is queued",
    "dist.statusStopped": "Paused — retry available",
    "dist.statusSkipped": "Not selected",
    "suggest.accept": "Accept",
    "suggest.dismiss": "Dismiss",
    "suggest.btn": "Suggest",
    "suggest.loading": "Suggesting…",
    "suggest.readyCount": "{count} editorial suggestions ready",
    "suggest.noneNew": "No new suggestions right now",
    "dist.scheduleAccounts": "Only these accounts will be scheduled — {accounts}",
    "dist.removePhotos": "Remove extra photos for {name}.",
    "dist.shorten": "Shorten the text for {name}.",
    "dist.missingAccount": "Choose a valid X account in Channels.",
    "dist.photoCount": "Photos · {count}",
    "dist.scheduleToggle": "Schedule on Server…",
    "dist.scheduleSubmit": "Schedule ({count})",
    "dist.scheduling": "Scheduling…",
    "dist.scheduleCancel": "Cancel",
    "dist.scheduledOk": "Scheduled on city server ({count} accounts)",
    "dist.scheduleFutureErr": "Choose a future time",
    "sp.review": "Review",
    "sp.published": "Published",
    "sp.skipped": "Skipped",
    "sp.opening": "Opening…",
    "sp.needsReview": "Needs attention",
    "sp.filled": "Filled · Check in editor",
    "sp.readyCount": "Ready to review {count}/{total}",
    "sp.sentCount": "Published {count}/{total}",
    "sp.skippedCount": "Skipped {count}",
    "sp.more": "More",
    "sp.copy": "Copy Draft",
    "sp.manage": "Manage Task",
    "sp.endWarning": "Ending this task closes draft tabs.",
    "sp.skipWarning": "Skipping may close this draft tab.",
    "sp.checking": "Checking draft…",
    "sp.loading": "Loading…",
    "sp.offline": "You’re offline.",
    "sp.blocked": "Check {account} first.",
    "sp.syncError": "Couldn’t refresh drafts.",
    "sp.blockedSave": "Save not confirmed",
    "sp.openStudio": "Open Workspace",
    "sp.openWorkspace": "Open Workspace",
    "sp.channelsBtn": "Channels",
    "sp.channelsBack": "← Back",
    "sp.channelsTitle": "Channels",
    "sp.channelsAdd": "+ Add Channel",
    "sp.channelsSourceCity": "City",
    "sp.channelsSourceBrowser": "Browser",
    "sp.channelsCustomize": "Edit",
    "sp.channelsReset": "Reset",
    "sp.channelsSave": "Save Channel",
    "sp.channelsCancel": "Cancel",
    "sp.channelsDetect": "Detect in Browser",
    "sp.channelsScanning": "Scanning…",
    "sp.channelsFormat": "Format",
    "sp.channelsEntity": "Entity scope",
    "sp.channelsSubtarget": "Publication / Page / Subreddit",
    "sp.channelsSubtargetHint": "Substack subdomain, LinkedIn URL/URN, or r/subreddit",
    "sp.channelsSaved": "Channels saved.",
    "sp.scopeAll": "All Accounts",
    "sp.scopeAria": "Switch account scope",
    "sp.cityAria": "Switch city",
    "sp.cityAdd": "+ Add City",
    "sp.cityPlaceholder": "Domain, e.g. city.example.org",
    "sp.cityInvalid": "Enter a valid https city domain.",
    "sp.cityTrustTitle": "Trust {host}",
    "sp.cityTrustDesc": "Allow ZuPost to connect to /post on this city domain.",
    "sp.cityTrustAllow": "Allow {host}",
    "sp.cityTrustCancel": "Cancel",
    "sp.cityTrustDenied": "Permission denied for {host}.",
    "sp.batchHead": "Batch Queue ({count})",
    "sp.batchStart": "Start Queue ({count})",
    "sp.batchGrantStart": "Grant & Start ({count})",
    "sp.batchClear": "Clear",
    "sp.batchRecapRule": "Recap · X Article only",
    "sp.batchQueued": "Queued {count} drafts",
    "sp.batchDone": "Started {count} draft deliveries.",
    "sp.openTab": "Review {name} draft",
    "sp.syncedMeta": "View Post ↗",
    "sp.retry": "Retry",
    "sp.endRun": "End Task",
    "sp.copied": "Copied",
    "sp.emptyQueue": "No drafts in progress.",
    "sp.quickHead": "Choose Draft",
    "sp.fromPost": "Drafts from Post",
    "sp.linkDraft": "Use open draft",
    "sp.updateDrafts": "Update {count} existing drafts",
    "sp.chooseOriginals": "Open each original draft in X and link it here. Only linked drafts will be updated.",
    "sp.originalOnly": "Original drafts only",
    "sp.chooseTab": "Choose an X draft number in this window",
    "sp.cancelChoice": "Cancel",
    "sp.missingLink": "Open a saved text draft in X for this account.",
    "sp.newInstead": "Create new drafts",
    "sp.updateInstead": "Use existing drafts",
    "sp.existingDrafts": "Switch to each X account and check the draft number.",
    "sp.closedDraft": "Filled. The tab closed. Check your drafts on the platform.",
    "sp.checkLocks": "Check the accounts and versions in Post.",
    "sp.waitingForReview": "Ready for review",
    "sp.readFailed": "Couldn’t read back this draft. Open the original and retry.",
    "sp.quickPrepare": "Prepare Drafts ({count})",
    "sp.quickChannelsEmpty": "Add at least one publishing channel first.",
    "sp.quickSetupChannels": "Add Channels",
    "sp.auditSummary": "{chars} characters · {images} images",
    "sp.recheckTab": "Refresh Preview",
  },
} as const;

export type MessageKey = keyof (typeof MESSAGES)["en"];

export function detectInitialLocale(
  explicitLangs?: readonly string[],
  querySearch?: string,
): Locale {
  if (querySearch !== undefined || typeof window !== "undefined") {
    const rawSearch = querySearch ?? window.location.search;
    const queryLang = new URLSearchParams(rawSearch).get("lang")?.toLowerCase();
    if (queryLang === "en") return "en";
    if (queryLang === "zh" || queryLang === "zh-hans" || queryLang === "zh-cn") return "zh-Hans";
    if (querySearch === undefined && typeof window !== "undefined") {
      try {
        const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);
        if (saved === "zh-Hans" || saved === "en") return saved;
      } catch {
        const noop = 0;
        void noop;
      }
    }
  }
  const chromeUiLang =
    typeof chrome !== "undefined" && typeof chrome.i18n?.getUILanguage === "function"
      ? chrome.i18n.getUILanguage()
      : "";
  const langs =
    explicitLangs ??
    [
      chromeUiLang,
      ...(typeof navigator !== "undefined" ? [...(navigator.languages ?? []), navigator.language] : []),
    ].filter(Boolean);
  if (langs.some((l) => l.toLowerCase().startsWith("zh"))) {
    return "zh-Hans";
  }
  if (langs.length > 0) {
    return "en";
  }
  return "en";
}

export function formatMessage(
  locale: Locale,
  key: MessageKey,
  vars?: Readonly<Record<string, string | number>>,
): string {
  const table = MESSAGES[locale];
  let out: string = table[key];
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      out = out.replaceAll(`{${k}}`, String(v));
    }
  }
  return out;
}

export interface DraftKindDescriptor {
  readonly id?: string;
  readonly format: "article" | "short" | "carousel" | "video";
  readonly workKind?: CityWorkKind;
  readonly edition?: "story" | "manuscript";
  readonly origin?: "draft" | "archive-deck";
  readonly segmentCount?: number;
  readonly deckSections?: readonly unknown[];
  readonly deckManuscripts?: Readonly<Record<string, unknown>>;
  readonly articleBlocks?: readonly unknown[];
}

export function resolveDraftWorkKind(
  draft: DraftKindDescriptor,
): CityWorkKind | "post" | "thread" {
  if (draft.format === "short") {
    return (draft.segmentCount ?? 1) > 1 ? "thread" : "post";
  }
  if (draft.workKind) return draft.workKind;
  if (
    draft.edition === "manuscript" ||
    draft.edition === "story" ||
    (draft.id && /^recap-/i.test(draft.id)) ||
    (draft.deckManuscripts && Object.keys(draft.deckManuscripts).length > 0)
  ) {
    return "recap";
  }
  if (
    draft.origin === "archive-deck" ||
    (Boolean(draft.deckSections && draft.deckSections.length > 0) &&
      !Boolean(draft.articleBlocks && draft.articleBlocks.length > 0))
  ) {
    return "replay";
  }
  return "article";
}

export function resolveWorkKindMessageKey(
  kind: CityWorkKind | "post" | "thread",
): MessageKey {
  if (kind === "replay") return "kind.replay";
  if (kind === "recap") return "kind.recap";
  if (kind === "article") return "kind.article";
  if (kind === "transcript") return "kind.transcript";
  if (kind === "text") return "kind.text";
  if (kind === "thread") return "kind.thread";
  return "kind.post";
}

export function resolveDraftKindLabel(draft: DraftKindDescriptor, locale: Locale): string {
  return formatMessage(locale, resolveWorkKindMessageKey(resolveDraftWorkKind(draft)));
}

export function resolveMaterialKindMessageKey(
  item: Pick<CityMaterialItem, "kind" | "workKind">,
): MessageKey {
  if (item.workKind) return resolveWorkKindMessageKey(item.workKind);
  if (item.kind === "deck") return "kind.replay";
  if (item.kind === "audio") return "kind.audio";
  if (item.kind === "video") return "kind.video";
  if (item.kind === "image") return "kind.photo";
  if (item.kind === "link") return "kind.link";
  if (item.kind === "file") return "kind.file";
  return "kind.text";
}

export function resolveMaterialKindLabel(
  item: Pick<CityMaterialItem, "kind" | "workKind">,
  locale: Locale,
): string {
  return formatMessage(locale, resolveMaterialKindMessageKey(item));
}

export function resolveCreatorRoleLabel(
  rawRole: string | undefined,
  locale: Locale,
  fallbackWorkKind?: CityWorkKind,
): string | undefined {
  const clean = rawRole?.trim() ?? "";
  const low = clean.toLowerCase();
  if (
    low === "speaker" ||
    low === "performer" ||
    low === "presenter" ||
    low === "panelist" ||
    low === "host" ||
    clean === "主讲" ||
    clean === "讲者"
  ) {
    return formatMessage(locale, "role.speaker");
  }
  if (
    low === "editor" ||
    low === "compiler" ||
    low === "compiled by" ||
    low === "recap" ||
    clean === "整理者" ||
    clean === "整理"
  ) {
    return formatMessage(locale, "role.editor");
  }
  if (
    low === "author" ||
    low === "writer" ||
    low === "creator" ||
    clean === "作者"
  ) {
    return formatMessage(locale, "role.author");
  }
  if (clean) return clean;
  if (
    fallbackWorkKind === "replay" ||
    fallbackWorkKind === "recap" ||
    fallbackWorkKind === "transcript"
  ) {
    return formatMessage(locale, "role.speaker");
  }
  if (fallbackWorkKind === "article") {
    return formatMessage(locale, "role.author");
  }
  return undefined;
}

export function formatCreatorAttribution(
  input: {
    readonly creator?: readonly CityCreatorCredit[];
    readonly creditText?: string;
    readonly workKind?: CityWorkKind;
  },
  locale: Locale,
  opts?: { readonly includeCreditText?: boolean },
): string {
  const groups: Array<{ readonly roleLabel: string; readonly names: string[] }> = [];
  const bareNames: string[] = [];

  for (const person of input.creator ?? []) {
    const display =
      person.name?.trim() ||
      (person.handle?.trim() ? `@${person.handle.trim().replace(/^@+/, "")}` : "") ||
      person.did?.trim() ||
      "";
    if (!display) continue;
    const roleLabel = resolveCreatorRoleLabel(
      person.role ?? person.roleName,
      locale,
      input.workKind,
    );
    if (!roleLabel) {
      if (!bareNames.includes(display)) bareNames.push(display);
      continue;
    }
    const existing = groups.find((g) => g.roleLabel === roleLabel);
    if (existing) {
      if (!existing.names.includes(display)) existing.names.push(display);
    } else {
      groups.push({ roleLabel, names: [display] });
    }
  }

  const nameSep = locale === "zh-Hans" ? "、" : ", ";
  const roleSep = locale === "zh-Hans" ? "：" : ": ";
  const parts: string[] = [];
  for (const g of groups) {
    parts.push(`${g.roleLabel}${roleSep}${g.names.join(nameSep)}`);
  }
  if (bareNames.length > 0) {
    parts.push(bareNames.join(nameSep));
  }
  const cleanCredit = input.creditText?.trim() ?? "";
  if (opts?.includeCreditText !== false && cleanCredit && !parts.includes(cleanCredit)) {
    parts.push(cleanCredit);
  }
  return parts.join(" · ");
}

export function useLocale(): {
  readonly locale: Locale;
  readonly setLocale: (next: Locale) => void;
  readonly toggleLocale: () => void;
  readonly t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
} {
  const [locale, setLocaleState] = useState<Locale>(detectInitialLocale);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = locale;
    }
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    } catch {
      return;
    }
  }, [locale]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onStorage = (ev: StorageEvent): void => {
      if (ev.key === LOCALE_STORAGE_KEY && (ev.newValue === "zh-Hans" || ev.newValue === "en")) {
        setLocaleState(ev.newValue);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
  }, []);

  const toggleLocale = useCallback(() => {
    setLocaleState((prev) => (prev === "zh-Hans" ? "en" : "zh-Hans"));
  }, []);

  const t = useCallback(
    (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => formatMessage(locale, key, vars),
    [locale],
  );

  return { locale, setLocale, toggleLocale, t };
}
