# Blades Sheets

For a Blades in the Dark vault only. One call checks every scoundrel and
crew note:

```bash
gma fitd-check "<vault>"
```

In a vault with no Blades notes it prints one line saying nothing was
checked. It reads only and never writes. It prints findings by note
and check, each as `LEVEL`, where and why, with the book page. Report
`ERROR` and `WARNING` rows as findings and `INFO` rows as Info.

Every finding is advice: a house rule can move any of them on purpose,
so the GM may dismiss any one as a house rule.
