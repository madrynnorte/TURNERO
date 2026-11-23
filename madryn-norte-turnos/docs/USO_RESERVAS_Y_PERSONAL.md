# Reservas, cobros y personal

- En **Reservas**, las pestañas separan reservas (turnos, fijos y cumpleaños) de ocupaciones (actividades, torneos, eventos y mensuales). **Todas** reúne ambos grupos. La agenda siempre muestra la ocupación completa.
- Los filtros se editan en la cabecera de cada columna. El reporte descarga únicamente la consulta visible, con sus filtros y semana. En el celular se puede deslizar la tabla; la columna con el cliente o la persona permanece visible.
- Al crear o editar una reserva se elige su **Tipo de turno**. El tipo propone un color pastel; se puede cambiar manualmente. La modalidad mensual registra los pagos separados de cada encuentro.
- En **Personal que cubre**, seleccionar una persona y, si hace falta, **Otra persona**. **Guardar reserva / Guardar cambios** guarda la reserva y la cobertura juntos. Por defecto usa el horario del turno; se puede ajustar la entrada y salida. Los registros existentes se conservan.
- Una misma persona en dos canchas al mismo tiempo cuenta una sola vez en Personal. Por ejemplo: Juan cubre dos reservas de 19 a 21: ambas coberturas se ven, pero Juan suma 2 h. Dos personas distintas en ese horario suman 2 h cada una.
- Se puede consultar Personal por día o semana, persona y origen. Las horas adicionales se incluyen en la misma cuenta sin duplicar minutos superpuestos. La columna de horas muestra el tiempo contabilizado y avisa cuando comparte horario con otra cobertura.
- Para una seña al crear, abrir **Registrar seña recibida**. Luego se pueden registrar señas, pagos o saldos al editar, en **Seña / pago**. Cada cobro registra importe, destino (Madryn Norte o Buffet Madryn Norte), medio y fecha. La seña reduce el saldo; no cambia el estado de la reserva automáticamente.
- **Cobros → Agregar pago → Ingreso mensual libre** permite ingresar cliente o actividad, período y monto sin crear ni modificar la agenda. **Abono mensual** sigue disponible para series que ya existen.
- Los ingresos se resumen por la semana en que se recibió el dinero. El destino indica quién recibió el pago: un turno cobrado por Buffet Madryn Norte sigue siendo ingreso por turnos, separado de ventas del buffet. Los pagos anteriores sin destino quedan como **Sin especificar**.
- **Reporte** descarga un archivo que abre Excel. **Turnos e ingresos → Sacar reporte** imprime el resumen y la agenda o permite guardarlos como PDF desde el navegador.

## Verificación de esta actualización

- Compilación, tipos y revisión automática.
- Pruebas locales de pagos, señas, mensuales, personal y guardado conjunto, sin alterar registros reales.
- Pruebas de horas con ambas canchas simultáneas, superposiciones parciales, horarios incluidos dentro de otros, cambios de día y personas distintas.
- Revisión visual en pantalla de 390 × 844 y en escritorio. Los gestos físicos de iPhone y Android requieren comprobación en esos dispositivos.

La actualización de base necesaria es `drizzle/0005_monthly_income.sql`. Solo agrega campos y el tipo Mensual; conserva los cobros y horas existentes.
