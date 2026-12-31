return {
  "mason-org/mason.nvim",
  opts = {
    ui = {
      icons = {
        package_installed = "✓",
        package_pending = "➜",
        package_uninstalled = "✗",
      },
    },
  },
  config = function(_, opts)
    require("mason").setup(opts)

    -- formatters that are not language servers
    local registry = require("mason-registry")
    registry.refresh(function()
      for _, name in ipairs({ "stylua" }) do
        local ok, pkg = pcall(registry.get_package, name)
        if ok and not pkg:is_installed() and not pkg:is_installing() then
          pkg:install()
        end
      end
    end)
  end,
}
