# Design: line ends in a soundtrack's name

`escapeAttribute` replaces `[\u0000-\u001f\u007f\u2028\u2029]`, each by one space, before it trims. JavaScript ends a line for `.` at
`\n`, `\r`, U+2028 and U+2029 (ECMA-262, LineTerminator); the first two are in the range replaced before. A name without
them stays as it is.
