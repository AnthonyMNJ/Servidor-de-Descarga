"""
Ticket de la cola de espera (lo usan los servidores CON sincronización).

Cuando un cliente encuentra el servidor lleno, deja un ticket en la cola y se
duerme esperando su propio Event. Cuando otro cliente termina, en lugar de dejar
su lugar libre (donde cualquier hilo podría "colarse"), se lo TRANSFIERE
directamente al primer ticket de la cola y lo despierta con set().

Así el lugar nunca queda vacío mientras haya alguien esperando:
sale uno → entra uno → sale uno → entra uno.
"""
import threading


class TicketEspera:
    def __init__(self, cliente_id, hilo_id, **datos):
        self.cliente_id = cliente_id
        self.hilo_id = hilo_id        # id del hilo que espera (para registrarlo bien)
        self.datos = datos            # p. ej. archivo y tamaño en el servidor complejo
        self.t_cola = None            # cuándo entró a la cola
        self.slot = None              # slot que le transfirieron (servidor complejo)
        self.atendido = threading.Event()  # se activa cuando le pasan un lugar

    def __repr__(self):
        return str(self.cliente_id)
