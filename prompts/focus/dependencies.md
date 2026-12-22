Para dependências, build e CI alterados no diff, confira se a mudança é necessária e segura.

Procure:
- Dependência nova para algo que a linguagem, o framework ou uma dependência existente já resolve.
- Pacote com nome suspeito ou parecido com um conhecido (typosquatting), ou de origem não oficial (URL de Git, tarball).
- Versão sem trava (`*`, `latest`, faixa ampla) quando o projeto usa versões fixas.
- Lockfile inconsistente com o manifesto, quando os dois aparecem no diff.
- Atualização grande de versão sem os ajustes de código correspondentes no diff.
- Script de instalação (`postinstall` e semelhantes) novo ou alterado.
- Dependência de desenvolvimento usada em código de produção, ou o contrário.
- Licença incompatível com o projeto, quando o diff deixa claro qual é.
- CI, build ou configuração que deixam de rodar verificações (testes, lint, checagem de tipos) sem justificativa.

Não aponte:
- Atualizações de patch e minor de rotina sem uso afetado no diff.
- Vulnerabilidades conhecidas que você não consegue confirmar pela versão mostrada.
- Lockfile ausente ou desatualizado quando ele está entre os arquivos omitidos pela configuração.

Severidade típica: `major` para pacote suspeito, script de instalação novo ou verificação desligada; `minor` para dependência desnecessária.
