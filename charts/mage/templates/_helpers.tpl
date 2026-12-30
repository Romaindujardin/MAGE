{{/* Nom du chart. */}}
{{- define "mage.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{/* Nom complet. */}}
{{- define "mage.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- $name := default .Chart.Name .Values.nameOverride -}}
{{- if contains $name .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{/* Labels communs. */}}
{{- define "mage.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
app.kubernetes.io/name: {{ include "mage.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}

{{/* Sélecteurs immuables. */}}
{{- define "mage.selectorLabels" -}}
app.kubernetes.io/name: {{ include "mage.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "mage.serviceAccountName" -}}
{{- if .Values.serviceAccount.create -}}
{{- default (include "mage.fullname" .) .Values.serviceAccount.name -}}
{{- else -}}
{{- default "default" .Values.serviceAccount.name -}}
{{- end -}}
{{- end -}}

{{- define "mage.secretName" -}}
{{- if .Values.existingSecret -}}
{{- .Values.existingSecret -}}
{{- else -}}
{{- printf "%s-secret" (include "mage.fullname" .) -}}
{{- end -}}
{{- end -}}

{{- define "mage.pvcName" -}}
{{- if .Values.persistence.existingClaim -}}
{{- .Values.persistence.existingClaim -}}
{{- else -}}
{{- printf "%s-data" (include "mage.fullname" .) -}}
{{- end -}}
{{- end -}}

{{/* Image applicative : tag explicite prioritaire, sinon digest épinglé, sinon appVersion. */}}
{{- define "mage.image" -}}
{{- if .Values.image.tag -}}
{{ .Values.image.repository }}:{{ .Values.image.tag }}
{{- else if .Values.image.digest -}}
{{ .Values.image.repository }}@{{ .Values.image.digest }}
{{- else -}}
{{ .Values.image.repository }}:{{ .Chart.AppVersion }}
{{- end -}}
{{- end -}}

{{/*
Valeur de TRUST_PROXY : uniquement des IP ou CIDR exacts du contrôleur Ingress,
séparés par des virgules si nécessaire. Sans Ingress, vide = loopback.
*/}}
{{- define "mage.trustProxy" -}}
{{- $value := trim (toString .Values.config.trustProxy) -}}
{{- if and .Values.ingress.enabled (not $value) -}}
{{- fail "config.trustProxy est obligatoire avec ingress.enabled=true : indiquez l'IP ou le CIDR exact des pods du contrôleur Ingress (jamais \"1\")" -}}
{{- end -}}
{{- if $value -}}
{{- $ipv4 := "((25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])[.]){3}(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])" -}}
{{- $ipv6 := "(([0-9A-Fa-f]{1,4}:){7}[0-9A-Fa-f]{1,4}|([0-9A-Fa-f]{1,4}:){1,7}:|([0-9A-Fa-f]{1,4}:){1,6}:[0-9A-Fa-f]{1,4}|([0-9A-Fa-f]{1,4}:){1,5}(:[0-9A-Fa-f]{1,4}){1,2}|([0-9A-Fa-f]{1,4}:){1,4}(:[0-9A-Fa-f]{1,4}){1,3}|([0-9A-Fa-f]{1,4}:){1,3}(:[0-9A-Fa-f]{1,4}){1,4}|([0-9A-Fa-f]{1,4}:){1,2}(:[0-9A-Fa-f]{1,4}){1,5}|[0-9A-Fa-f]{1,4}:((:[0-9A-Fa-f]{1,4}){1,6})|:((:[0-9A-Fa-f]{1,4}){1,7}|:))" -}}
{{- $ipv4Pattern := printf "^%s(/(3[0-2]|[12][0-9]|[1-9]))?$" $ipv4 -}}
{{- $ipv6Pattern := printf "^%s(/(12[0-8]|1[01][0-9]|[1-9][0-9]?))?$" $ipv6 -}}
{{- range (splitList "," $value) -}}
{{- $entry := trim . -}}
{{- if not (or (regexMatch $ipv4Pattern $entry) (regexMatch $ipv6Pattern $entry)) -}}
{{- fail (printf "config.trustProxy invalide (%q) : indiquez uniquement l'IP ou le CIDR exact des pods du contrôleur Ingress, séparés par des virgules si nécessaire (un nombre de sauts comme \"1\" ou un CIDR universel comme 0.0.0.0/0 ou ::/0 est interdit)" $entry) -}}
{{- end -}}
{{- end -}}
{{- end -}}
{{- default "loopback" $value -}}
{{- end -}}
