---
name: interactive-film
description: |
  互动影游剧情树、选项与 flags。配合 interactive_film_* 动作。
---

# 互动影游

- 节点写清进入条件与离开后果；选项必须改变 flags 或关系。
- 改图只走 harness 动作（connect_choice / remove_node），聊天不能当真相。
- 避免假分支：每个选择应有可感知差异。
