"use client";

import { useState } from "react";
import { ConfirmDeleteButton } from "@/components/confirm-delete-button";
import { ErrorModal } from "@/components/error-modal";
import { excluirCliente } from "../actions";

export function ExcluirClienteButton({ clienteId, nome }: { clienteId: string; nome: string }) {
  const [erro, setErro] = useState<string | null>(null);

  return (
    <>
      <ConfirmDeleteButton
        label="Excluir cliente"
        size="sm"
        title={`Excluir ${nome}?`}
        description="Os veículos, agendamentos e testes deste cliente também serão excluídos. Essa ação não pode ser desfeita."
        onConfirm={async () => {
          // Em caso de sucesso a action redireciona pra lista; só volta valor quando há erro.
          const resultado = await excluirCliente(clienteId);
          if (resultado?.erro) setErro(resultado.erro);
        }}
      />
      <ErrorModal erro={erro} onClose={() => setErro(null)} title="Não foi possível excluir" />
    </>
  );
}
