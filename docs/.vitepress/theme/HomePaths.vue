<script setup>
import { withBase } from 'vitepress';

const paths = [
  { index: '01', label: '教程', title: '先运行，再动手', text: '构建便签助手，走通一次工具循环。', link: '/guide/getting-started.html' },
  { index: '02', label: '概念', title: '理解各层的职责', text: '沿着结构、资源与调用，认识组合方式。', link: '/concepts/' },
  { index: '03', label: '参考', title: '按需查阅契约', text: '遇到具体问题，查清行为、依据与边界。', link: '/README.html' },
];

function spotlight(event) {
  const box = event.currentTarget.getBoundingClientRect();
  event.currentTarget.style.setProperty('--mx', `${event.clientX - box.left}px`);
  event.currentTarget.style.setProperty('--my', `${event.clientY - box.top}px`);
}
</script>

<template>
  <nav class="hero-paths" aria-label="文档学习路径">
    <a v-for="path in paths" :key="path.link" :href="withBase(path.link)" @pointermove="spotlight">
      <span class="hero-path-index">{{ path.index }}</span>
      <span class="hero-path-body">
        <span class="hero-path-label">{{ path.label }}</span>
        <span class="hero-path-title">{{ path.title }}</span>
        <span class="hero-path-text">{{ path.text }}</span>
      </span>
      <span class="hero-path-arrow" aria-hidden="true">→</span>
    </a>
  </nav>
</template>
