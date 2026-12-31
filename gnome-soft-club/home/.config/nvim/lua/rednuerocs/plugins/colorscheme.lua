return {
  'projekt0n/github-nvim-theme',
  name = 'github-theme',
  lazy = false, -- make sure we load this during startup if it is your main colorscheme
  priority = 1000, -- make sure to load this before all the other start plugins
  config = function()
    require('github-theme').setup({
      options={
        -- Compiled file's destination location
        compile_path = vim.fn.stdpath('cache') .. '/github-theme',
        compile_file_suffix = '_compiled', -- Compiled file suffix
        hide_end_of_buffer = true, -- Hide the '~' character at the end of the buffer for a cleaner look
        hide_nc_statusline = true, -- Override the underline style for non-active statuslines
        transparent = true,       -- Disable setting bg (make neovim's background transparent)
        terminal_colors = true,    -- Set terminal colors (vim.g.terminal_color_*) used in `:terminal`
        dim_inactive = false,      -- Non focused panes set to alternative background
        module_default = true,     -- Default enable value for modules
        styles = {                 -- Style to be applied to different syntax groups
          comments = 'NONE',       -- Value is any valid attr-list value `:help attr-list`
          functions = 'NONE',
          keywords = 'NONE',
          variables = 'NONE',
          conditionals = 'NONE',
          constants = 'NONE',
          numbers = 'NONE',
          operators = 'NONE',
          strings = 'NONE',
          types = 'NONE',
        },
        inverse = {                -- Inverse highlight for different types
          match_paren = false,
          visual = false,
          search = false,
        },
        darken = {                 -- Darken floating windows and sidebar-like windows
          floats = true,
          sidebars = {
            enable = true,
            list = {},             -- Apply dark background to specific windows
          },
        },
        modules = {                -- List of various plugins and additional options
      -- ...
        },
      },
      palettes = {
        -- Soft Club night: the same colours as the terminal theme
        github_dark_dimmed = {
          orange = '#ef8354',
          red = { base = '#ef8354', bright = '#ff9d70' },
          green = { base = '#7fc8a9', bright = '#9adcc0' },
          yellow = { base = '#e3c27a', bright = '#f0d595' },
          blue = { base = '#7fb2dd', bright = '#a0c8ea' },
          magenta = { base = '#a9aee0', bright = '#c3c7ef' },
          pink = { base = '#c3c7ef', bright = '#dcdff7' },
          cyan = { base = '#7fc4cf', bright = '#a5dde5' },
          fg = { default = '#d5e3e7', muted = '#8da9b2', subtle = '#75939d' },
          canvas = { default = '#0f222b', overlay = '#14303b', inset = '#0b1b22', subtle = '#14303b' },
          border = { default = '#3a5c68', muted = '#294956' },
          accent = { fg = '#7fc4cf', emphasis = '#2b7587' },
        },
      },
      specs = {
        github_dark_dimmed = {
          syntax = {
            comment = '#75939d',
            keyword = '#ef8354',
            conditional = '#ef8354',
            string = '#a5dde5',
            func = '#a9aee0',
            const = '#7fc4cf',
            number = '#7fc4cf',
            type = '#e3c27a',
          },
        },
      },
      groups = {},
      })
    vim.cmd('colorscheme github_dark_dimmed')
  end,
}
