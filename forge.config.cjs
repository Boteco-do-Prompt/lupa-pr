module.exports = {
  packagerConfig: {
    name: 'Lupa PR',
    executableName: 'lupa-pr',
    asar: true,
    icon: 'dist/icons/logo.png',
    ignore: /^\/(?!dist(?:\/|$)|prompts(?:\/|$)|package\.json$|node_modules(?:\/|$))|^\/dist\/tests(?:\/|$)/,
  },
  makers: [
    { name: '@electron-forge/maker-zip', platforms: ['linux'] },
    {
      name: '@electron-forge/maker-deb',
      config: {
        options: {
          name: 'lupa-pr',
          productName: 'Lupa PR',
          genericName: 'Revisor de PRs com IA',
          categories: ['Development'],
          icon: 'dist/icons/logo.png',
          maintainer: 'Lupa PR',
          homepage: 'https://github.com',
        },
      },
    },
  ],
};
