# 项目介绍

Munus 是基于 [DSH](https://github.com/deepseek-ai/deepseek-harness) 开发的 AI 原生模拟联合国会议平台。它支持常规模联会议，也延续了 [ASYA MUN（非对称联动自动化系统）](https://github.com/Stanley-233/asya-mun) 为危机联动和历史委员会设计的功能。

## 会前用本地助手准备材料

[安装桌面端](../guide/install)并[配置模型与 API 密钥](../guide/models)后，无需登录会议服务，就可以请助手[查找联合国官方文件](../delegate/research)、整理立场材料。学团也可以在建会前起草指令模板，稍后再导入会议。

## 会中用联机工作台协作

代表和学团连接同一台会议服务器，按各自在会议中的权限开展工作。

- **代表**可以[查看会议消息](../delegate/messages)，向学团[提交指令](../delegate/submit)，收到批复后在原指令上修改并重提。
- **学团**可以[创建会议](../chair/)、分配席位、推进模拟时间和回合，向全场或指定席位发布消息。也可以[请助手编排回合和设计指令模板](../chair/agent)。
- **主办方**可以[自行部署会议服务](../deployment/)，管理账号和会议成员。服务端独立运行，使用 SQLite 保存数据。

## 开源与致谢

Munus [源代码](https://github.com/Stanley-233/munus)采用 [Mozilla Public License 2.0](https://github.com/Stanley-233/munus/blob/main/LICENSE) 开源。Munus 名称、Logo、应用图标及配套视觉主题不随该协议授权，保留所有权利。未经明确授权，不得在第三方发行、衍生项目或商业宣传中复用。

视觉设计感谢[五饼二鱼贩売机](https://mp.weixin.qq.com/s/ZW9_0pnaFxza2zc7FVuTNA)。
