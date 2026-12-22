Em mudanças de interface, confira se a tela continua usável por teclado, por leitor de tela e por quem enxerga pouco.

Procure:
- Elementos interativos sem nome acessível: botão só com ícone sem `aria-label`, campo sem `label` associado, imagem informativa sem `alt`.
- Elementos clicáveis que não recebem foco nem respondem ao teclado (`div` com `onClick` sem `role` e sem tratamento de teclado).
- Foco perdido ou preso: modal que não move nem devolve o foco, foco invisível, ordem de tabulação quebrada.
- Informação transmitida só por cor ou só por ícone.
- Contraste insuficiente em texto e componentes novos, quando o diff mostra as cores.
- Mudanças importantes na tela (erros, carregamento, avisos) sem anúncio para tecnologias assistivas.
- ARIA usado errado: `role` que contradiz o elemento, atributo inválido, `aria-hidden` em conteúdo focável.

Não aponte:
- Mudanças que não tocam a interface.
- Recomendações genéricas de acessibilidade sem um elemento concreto do diff.

Severidade típica: `major` quando impede o uso por teclado ou leitor de tela; `minor` nos demais casos.
