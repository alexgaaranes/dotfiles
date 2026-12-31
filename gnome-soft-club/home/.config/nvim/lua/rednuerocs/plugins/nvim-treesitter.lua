-- Parsers to install. Highlighting itself is built into Neovim and is switched
-- on by the FileType autocommand below.
local parsers = {
  "bash", "c", "css", "dockerfile", "gitignore", "graphql", "html", "java",
  "javascript", "json", "latex", "lua", "markdown", "markdown_inline", "prisma",
  "python", "query", "sql", "svelte", "tsx", "typescript", "vim", "vimdoc", "yaml",
}

return {
  {
    "nvim-treesitter/nvim-treesitter",
    branch = "main",
    lazy = false, -- this branch does not support lazy-loading
    build = ":TSUpdate",
    config = function()
      require("nvim-treesitter").install(parsers)

      vim.api.nvim_create_autocmd("FileType", {
        group = vim.api.nvim_create_augroup("UserTreesitter", {}),
        callback = function(ev)
          -- VimTeX does its own LaTeX highlighting and needs it
          if ev.match == "tex" or ev.match == "plaintex" then
            return
          end
          -- does nothing for filetypes without a parser
          if pcall(vim.treesitter.start, ev.buf) then
            local lang = vim.treesitter.language.get_lang(ev.match)
            if lang and vim.treesitter.query.get(lang, "indents") then
              vim.bo[ev.buf].indentexpr = "v:lua.require'nvim-treesitter'.indentexpr()"
            end
          end
        end,
      })

      -- grow/shrink the selection by syntax node (built into Neovim as an/in)
      vim.keymap.set("n", "<C-space>", "van", { remap = true, desc = "Select syntax node" })
      vim.keymap.set("x", "<C-space>", "an", { remap = true, desc = "Grow selection to parent node" })
      vim.keymap.set("x", "<bs>", "in", { remap = true, desc = "Shrink selection to child node" })
    end,
  },
  {
    "windwp/nvim-ts-autotag",
    event = { "BufReadPre", "BufNewFile" },
    opts = {},
  },
}
