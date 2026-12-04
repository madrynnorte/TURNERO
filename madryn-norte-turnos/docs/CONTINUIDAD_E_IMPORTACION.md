# Continuidad de turnos fijos

Los turnos fijos se repiten semanalmente sin fecha de finalización. La agenda,
las consultas de personal y la disponibilidad pública usan las mismas reglas.
Al consultar una semana futura se crean sus reservas y la cobertura correspondiente,
sin volver a cargar precios ni horarios manualmente.

Al eliminar un fijo se ofrecen dos opciones:

- **Solo este día:** libera esa fecha y registra una excepción permanente.
- **Detener continuidad:** elimina esa fecha y las siguientes. Conserva las
  fechas anteriores y los cobros registrados.

Mover una fecha no vuelve a crear el turno en el horario original. Una copia
es una reserva independiente.

## Actualización del 4 de diciembre de 2026

El Excel vigente y el calendario del Clausura se cruzaron desde el 23/11.
Se eligió **DIC 1** sin espacio final y se interpretó **DIC 3** como la semana
del 14/12, corrigiendo el mes equivocado en sus encabezados únicamente para
la carga. No se modificó el archivo Excel.

- Grises: turnos fijos, con continuidad semanal.
- Lisiadas, Banfield y Silvina Hockey: mensualizados, sin importe por encuentro.
- Actividades propias y partidos de Madryn Norte: sin importe.
- Reservas restantes: $40.000. Tomi: $20.000. Cumpleaños: $150.000.
- Yani asignada a todas las reservas y partidos cargados.
- Torneo Polis excluido de diciembre.
- Los bloques genéricos de Torneo +30 se reemplazan por los 54 partidos del
  calendario, hasta el 29/1/2027. El receso del 24/12 al 2/1 corresponde a los
  partidos; no se usa como cierre general de las canchas.

Las fechas explícitamente vacías para un fijo en el Excel se conservan como
excepciones. Después de la última semana del archivo, la continuidad sigue
automáticamente. Los registros históricos anteriores al alcance y los pagos
existentes se conservan.

## Operación

La migración necesaria es `drizzle/0006_continuous_reservations.sql`.
El programa `scripts/reconcile_turnero.py` prepara un plan SQL con un respaldo,
verifica el resultado en una copia aislada y agrega controles para rechazar
la carga si los datos cambian entre la preparación y la aplicación.
Los respaldos, el Excel y los planes con datos de clientes se guardan fuera
del repositorio, en una carpeta ignorada.

Las pruebas locales cubren la repetición más allá de un año, las excepciones,
el movimiento de una fecha, las consultas simultáneas, la continuidad de abonos,
la conservación de cobros y las horas sin duplicar cuando una persona cubre
ambas canchas.
