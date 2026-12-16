# Dépôt des exports de tickets de taxation (OmniVista 8770)

Déposer ici les fichiers CSV (ou Excel) exportés depuis le module
**Comptabilité / Taxation** de la 8770.

But : retrouver le **numéro appelant** de chaque appel entrant vers un pilote
CCD, que la supervision temps réel (port 2538) ne transmet pas, et compléter
la liste des appels hors ouverture.

Les fichiers de tickets eux-mêmes ne sont pas suivis par git (voir `.gitignore`) :
ils contiennent des numéros d'appelants (données personnelles).

Correspondance pilote → numéro appelé (SDA) :
- Pôle Famille  = 2403
- Hot-line 14   = 2988
- Habitat       = 2780

Appels de test du 2026-12-16 à retrouver dans un premier échantillon :
- 13:15 vers 2988, appelant attendu 2999
- 13:16 vers 2988, appelant attendu = portable de l'utilisateur
