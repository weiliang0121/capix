---
layout: home
markdownStyles: false
hero:
  name: CAPiX
  text: 组合已有能力，<br><span class="hero-glow">构筑自己的智能体。</span>
  tagline: 可组合、可观测、可恢复的 Agent 框架。通过资源接入能力，通过实体承载内容，让程序与模型共同推进工作。
  actions:
    - theme: brand
      text: 构建第一个智能体 →
      link: /guide/getting-started
    - theme: alt
      text: 为什么用 CAPiX
      link: /why
    - theme: alt
      text: 开发者手记
      link: /essays/
---

<script setup>
import CompositionVisual from './.vitepress/theme/CompositionVisual.vue';
</script>

<div class="home-composition">
  <CompositionVisual />
</div>

<div class="home-content">
  <div class="home-block">
    <div>
      <p class="home-eyebrow">BUILT THROUGH COMPOSITION</p>
      <h2>复杂从组合中展开，可靠由每一层的边界维持。</h2>
      <p>从已有的系统、接口、文件与代码开始，让模型参与理解、判断和生成。一个节点完成一部分工作，一个组合也能成为下一层的能力；每一层都说清可用的操作与结果的交接。</p>
    </div>
    <div class="home-principles">
      <section>
        <span class="principle-index">01 / COMPOSE</span>
        <h3>用结构组织工作</h3>
        <p>Node 表达一步工作，Group 组合成员，Scene 组织入口。Tool 是普通 Group 预设，可以继续与程序步骤组合。</p>
        <a href="./examples/structure">看结构与资源 <span aria-hidden="true">↗</span></a>
      </section>
      <section>
        <span class="principle-index">02 / OBSERVE</span>
        <h3>让事实各有归属</h3>
        <p>业务内容、模型交换与调用拥有各自的事实和生命周期。按需要接入记录与诊断，追踪发生了什么。</p>
        <a href="./examples/runtime">看工具与记录 <span aria-hidden="true">↗</span></a>
      </section>
      <section>
        <span class="principle-index">03 / RECOVER</span>
        <h3>把恢复边界写清楚</h3>
        <p>Checkpoint 依靠显式恢复点和完整依据。恢复范围由契约约束，不承诺恢复 JavaScript 栈或任意外部效果。</p>
        <a href="./checkpoints">阅读恢复契约 <span aria-hidden="true">↗</span></a>
      </section>
    </div>
  </div>

  <div class="home-block">
    <div>
      <p class="home-eyebrow">IN CODE</p>
      <h2>两个节点，一组工具。</h2>
      <p>这是教程里便签助手的真实源码：节点声明自己需要的资源操作，Tool 把它们登记为模型可以选择的工具。</p>
      <ol class="home-steps">
        <li><code>deps</code> 只申请读取或追加，节点拿不到其余操作。</li>
        <li><code>run</code> 通过 <code>work.resources</code> 完成这一步工作。</li>
        <li>Tool 登记节点与输入约束，模型只提出选择。</li>
      </ol>
      <a class="home-link" href="./guide/getting-started">从头构建它 <span aria-hidden="true">→</span></a>
    </div>
    <div class="vp-doc home-code">

::: code-group

<<< ../examples/notes/assistant.mjs#nodes{js} [节点]

<<< ../examples/notes/assistant.mjs#tool-registration{js} [工具登记]

:::

  </div>
  </div>

  <div class="home-next">
    <div>
      <p class="home-eyebrow">WHY CAPiX</p>
      <h2>这些边界，从具体的问题中来。</h2>
      <p>了解这套分解方式的选择、适用场景与使用代价。</p>
    </div>
    <a class="home-next-link" href="./why">为什么用 CAPiX <span aria-hidden="true">→</span></a>
  </div>

  <div class="home-notes">
  <section class="home-section" aria-labelledby="psi">
    <p class="home-eyebrow">WORKBENCH</p>
    <h2 id="psi">Psivi · CAPiX 的开发工作台</h2>
    <p>在本地项目里和开发 Agent 一起构建、测试自己的 CAPiX 智能体。Mac 版支持 Apple Silicon（macOS 13 及以上），需自备模型 API Key。</p>
    <a href="https://weiliang0121.github.io/psivi-releases/">访问 Psivi 官网 <span aria-hidden="true">↗</span></a>
  </section>

  <section class="home-section" aria-labelledby="creation-and-thanks">
    <p class="home-eyebrow">ACKNOWLEDGEMENTS</p>
    <h2 id="creation-and-thanks">创作与致谢</h2>
    <p>CAPiX 由 <a href="https://github.com/weiliang0121">wei.liang</a> 与 Codex 共同设计和实现，也感谢 GPT-6 Astra 及其他 Agent 在讨论与交叉审查中的意见。</p>
  </section>
  </div>
</div>
