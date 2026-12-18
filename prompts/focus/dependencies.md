Para dependências adicionadas, removidas ou atualizadas no diff, verifique se a mudança é necessária e segura.

Procure:
- Dependência nova para algo que a linguagem, o framework ou uma dependência existente já resolve.
- Pacote com nome suspeito ou parecido com um conhecido (typosquatting), ou de origem não oficial (URL de Git, tarball).
- Versão sem trava em produção (`*`, `latest`, faixa ampla) quando o projeto usa versões fixas.
- Lockfile inconsistente com o manifesto, ou mudança de versão grande sem os ajustes de código correspondentes no diff.
- Scripts de instalação (`postinstall` e semelhantes) novos ou alterados.
- Dependência de desenvolvimento usada em código de produção, ou o contrário.
- Licença incompatível com o projeto, quando o diff deixa claro qual é.

Não aponte:
- Atualizações de patch e minor de rotina sem uso afetado no diff.
- Vulnerabilidades conhecidas que você não consegue identificar com certeza pela versão mostrada.

Severidade típica: `major` para pacote suspeito ou script de instalação novo; `minor` para dependência desnecessária.
