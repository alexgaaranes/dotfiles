# Lines configured by zsh-newuser-install
HISTFILE=~/.histfile
HISTSIZE=1000
SAVEHIST=1000
bindkey -v
# End of lines configured by zsh-newuser-install
# The following lines were added by compinstall
zstyle :compinstall filename '/home/rednuerocs/.zshrc'

autoload -Uz compinit
compinit
# End of lines added by compinstall

# JAVA
export JAVA_HOME=/usr/lib/jvm/jdk-21.0.8/
export PATH=$PATH:$JAVA_HOME/bin

# ADB
export PATH=$PATH:/home/rednuerocs/Downloads/platform-tools-latest-linux/platform-tools

# ZSH
alias zshconf="vim ~/.zshrc"

# Zoxide
eval "$(zoxide init zsh)"
alias cd="z"

# Starship
eval "$(starship init zsh)"

# ls
alias ls='ls --color=auto'


# fastfetch
fastfetch

export NVM_DIR="$HOME/.nvm"
export PATH="$NVM_DIR/versions/node/v24.11.0/bin:$PATH"; . "$NVM_DIR/nvm.sh" --no-use
[ -s "$NVM_DIR/bash_completion" ] && \. "$NVM_DIR/bash_completion"  # This loads nvm bash_completion

# The next line updates PATH for the Google Cloud SDK.
if [ -f '/home/rednuerocs/google-cloud-sdk/path.zsh.inc' ]; then . '/home/rednuerocs/google-cloud-sdk/path.zsh.inc'; fi

# The next line enables shell command completion for gcloud.
if [ -f '/home/rednuerocs/google-cloud-sdk/completion.zsh.inc' ]; then . '/home/rednuerocs/google-cloud-sdk/completion.zsh.inc'; fi

. "$HOME/.local/bin/env"


# Set up fzf key bindings and fuzzy completion
source /usr/share/fzf/key-bindings.zsh  # Use .zsh if using Zsh
source /usr/share/fzf/completion.zsh    # Use .zsh if using Zsh
export FZF_DEFAULT_OPTS="--height 30% --layout=reverse --border --margin=1 --padding=1"

# EDITOR
export EDITOR="nvim"
export VISUAL="nvim"


# bun completions
[ -s "/home/rednuerocs/.bun/_bun" ] && source "/home/rednuerocs/.bun/_bun"

# bun
export BUN_INSTALL="$HOME/.bun"
export PATH="$BUN_INSTALL/bin:$PATH"


# Added by Antigravity CLI installer
export PATH="/home/rednuerocs/.local/bin:$PATH"

export PATH=$PATH:/home/rednuerocs/.spicetify

# Spicetify
export PATH=$PATH:~/.spicetify

# pyenv

export PYENV_ROOT="$HOME/.pyenv"
[[ -d $PYENV_ROOT/bin ]] && export PATH="$PYENV_ROOT/bin:$PATH"
eval "$(pyenv init - bash)"

eval "$(pyenv virtualenv-init -)"

# Staden Package configuration
export STADENROOT="/opt/staden"
export PATH="$STADENROOT/bin:$PATH"

# Load Staden's internal environment variables
if [ -f "$STADENROOT/staden.profile" ]; then
    . "$STADENROOT/staden.profile"
fi

# >>> mamba initialize >>>
# !! Contents within this block are managed by 'micromamba shell init' !!
export MAMBA_EXE='/home/rednuerocs/bin/micromamba';
export MAMBA_ROOT_PREFIX='/home/rednuerocs/micromamba';
__mamba_setup="$("$MAMBA_EXE" shell hook --shell zsh --root-prefix "$MAMBA_ROOT_PREFIX" 2> /dev/null)"
if [ $? -eq 0 ]; then
    eval "$__mamba_setup"
else
    alias micromamba="$MAMBA_EXE"  # Fallback on help from micromamba activate
fi
unset __mamba_setup
alias clean-claude="rm -rf ~/.config/Claude/{Cache,\"Code Cache\",GPUCache,logs/*} && find ~/.claude/{debug,file-history,projects} -type f -mtime +14 -delete 2>/dev/null"
