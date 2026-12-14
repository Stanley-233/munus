<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/Lockup/Munus-Dark.svg">
    <img src="assets/brand/Lockup/Munus-Light.svg" alt="Munus" width="320">
  </picture>
</p>

<p align="center">
  <a href="https://stanley-233.github.io/munus/">用户手册</a> ·
  <a href="https://github.com/Stanley-233/munus/releases/latest">下载</a> ·
  <a href="CHANGELOG.md">更新日志</a>
</p>

Munus 是基于 [DSH](https://github.com/deepseek-ai/deepseek-harness) 开发的 AI 原生的模拟联合国会议平台。在普通会议之外，继承了 [ASYA MUN](https://github.com/Stanley-233/asya-mun) (非对称联动自动化系统) 专精于**危机联动、历史委员会**的丰富功能，并提供了 Agent 化的交互体验。

- **本地 AI 助手**：依托 DSH 工作台与内置模联技能，会前会中均可直接检索联合国官方文件、整理立场材料

- **联机会议工作台**：针对具有信息发布机制的会场（主要是历史委员会和联动会议）中，QQ或微信群聊体验糟糕的信息分发效率问题，开发了一套完整的服务端解决方案：
  - 会议筹备、成员席位与权限管理
  - 模拟时间轴与回合(会期)推进
  - 代表指令流转与批复
  - 以及面向全体的公开消息或指定席位的非对称消息分发
  - 并且，我们添加了 AI 助力学团工作的功能

## 项目理念

Munus 取自拉丁语 *mūnus*，有公职、职责、义务等含义。追溯英语 [*municipal*](https://ahdictionary.com/word/search.html?q=municipal) 的词源，会遇到一个拉丁词 *mūniceps*，意为「公民」。这个词由 *mūnus* 和 *capere*（承担）构成，按字面理解，公民就是「承担公共职责的人」。

我们在会场里花了那么多时间，站在不同国家的立场上讨论各自应当承担什么责任。散会以后，摘下胸牌，回到自己生活的地方，同样有一个问题值得想一想：**作为这个社会的一员，有哪些公共事务是我愿意、也有能力去承担的？**

对我来说，写 Munus 就是其中一件力所能及的事。

Munus 还可以拆成 **MUNus**，连起来可以说是「我们模联人」。我选择将 Munus 开源，也是因为我觉得，我们模联人应该有一套属于自己的软件，促成更智能的未来。

## 使用与开发

- **参会与办会**
  - 安装桌面端，可先[配置模型与 API 密钥](https://stanley-233.github.io/munus/guide/models)使用本地助手，再连接主办方指定的会议服务参与或组织会议
- **自行部署**
  - 会议服务端独立运行，使用 SQLite 保存数据。[部署指南](https://stanley-233.github.io/munus/deployment/) · [API 参考](https://stanley-233.github.io/munus/api/)
- **从源码运行**
  - 见[开发指南](AGENTS.md)

## 许可与致谢

- **源代码许可**
  - 本项目源代码遵循 [Mozilla Public License 2.0](LICENSE)（MPL-2.0）开源
  - 分发修改版本时，对原有源码文件所做的修改须继续以 MPL-2.0 公开源码；新增的独立文件可按其他协议发布
- **品牌与视觉资源**
  - Munus 名称、Logo、应用图标及配套视觉主题**不随 MPL-2.0 授权，保留所有权利**；未经明确授权，不得在第三方发行、衍生项目或商业宣传中复用
  - 设计致谢：[五饼二鱼贩売机](https://mp.weixin.qq.com/s/ZW9_0pnaFxza2zc7FVuTNA)

