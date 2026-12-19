# 工具、输出与记录

Tool 使用本地离线模型选择已登记工具并消费真实反馈。输出订阅交付业务内容，记录安装保存调用事实；调用退出探针核对关闭故障与占用释放。

先执行 `pnpm build`，再执行下列命令。所有示例均在本机 Node.js 中运行。

## 让普通 Group 自己决定是否执行整批调用

只导入 `capix-tool/calls` 即可准备目录和预检函数。下面的 Group 接收离线样本，先检查所有提议。第二项参数错误时，第一项也没有执行。更正后两个成员调用都生效。预检只控制何时开始，无法撤销执行期间已经生效的操作。

```sh
node examples/tool-calls.mjs
```

<<< ../../examples/tool-calls.mjs{js}

## 让模型选择工具并依据真实反馈回答

示例先让模型用两次离线请求完成翻译。第一轮选择翻译节点，第二轮读取真实反馈并回答「你好」。接着用同一个模型验证另一种装配。启用 `afterTools: 'return'` 后，Tool 在第一批反馈闭合后交还控制权。示例核对这次只发出一次请求，并用同步观测回执与交换实体交叉检查翻译结果。

```sh
node examples/tool.mjs
```

<<< ../../examples/tool.mjs{js}

## 跨多次运行消费输出，再解除订阅

同一个输出订阅接收前两次调用的逐字增量，解除后第三次调用仍能返回最终值。运行后核对事件中的调用身份各不相同、解除订阅后不再新增事件，以及空闲取消返回 false。

```sh
node examples/runner-output.mjs
```

<<< ../../examples/runner-output.mjs{js}

## 同时写业务记录与记录真实调用

节点通过资源写一条自定义记录，可选的 `bindRecording` 安装另行记录实际调用。运行后核对自定义正文与输入一致，并看到 Scene 和 Node 两条成功调用记录；本例没有配置磁盘持久化。

```sh
node examples/records.mjs
```

<<< ../../examples/records.mjs{js}

## 核对关闭故障与占用释放

这是一组诊断探针：主动制造正文与清理错误，检查两者都被保留，并核对 Runner 占用及本地 CP 占用释放。运行后 JSON 中的 checks 应全部为 true；低层身份复用只用于检查占用，不是业务恢复写法，也没有保存可恢复的 point。

```sh
node examples/invocation-exit.mjs
```

<<< ../../examples/invocation-exit.mjs{js}

## 接管前核对检查点

用同一个 Scene 和写入 Node 分别模拟四个中断窗口。父已记录返回时只重新接纳，子已保存回执时只读找回，缺子记录时保留现场，根已完成时只补发一次。例中的委托、版本和回执由宿主核对。每组都断言没有重复写入。[检查范围](../checkpoints.md#接管前核对声明)

```sh
node examples/checkpoint-inspection.mjs
```

<<< ../../examples/checkpoint-inspection.mjs{js}
