{{- define "k9s-web.name" -}}{{ .Release.Name }}-k9s-web{{- end -}}
{{- define "k9s-web.labels" -}}
app.kubernetes.io/name: k9s-web
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
{{- end -}}
{{- define "k9s-web.masterSecret" -}}{{ default (printf "%s-masterkey" (include "k9s-web.name" .)) .Values.masterKey.existingSecret }}{{- end -}}
{{- define "k9s-web.adminSecret" -}}{{ default (printf "%s-initial-admin" (include "k9s-web.name" .)) .Values.initialAdmin.existingSecret }}{{- end -}}
