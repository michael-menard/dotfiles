# Loaded by every zsh (interactive, login, ssh one-shot commands, launchd/CI scripts).
# mise shims on PATH so mise-managed tools (node, uv, omp, …) resolve in non-interactive shells too;
# interactive shells additionally run `mise activate` in .zshrc.
export PATH="$HOME/.local/share/mise/shims:$PATH"
[ -f "$HOME/.cargo/env" ] && . "$HOME/.cargo/env"
