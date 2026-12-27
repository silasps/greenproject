"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireArea } from "@/lib/auth/session";
import { canExcluirCliente } from "@/lib/auth/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { onlyDigits, isValidCpf, isValidCnpj } from "@/lib/utils/documento";
import { registrarAuditoria } from "@/lib/auditoria/registrar";

export async function salvarCliente(formData: FormData) {
  const { perfil } = await requireArea("clientes");

  const id = String(formData.get("id") || "");
  const tipo = String(formData.get("tipo"));
  const cnpjCpf = onlyDigits(String(formData.get("cnpj_cpf")));
  const nome = String(formData.get("nome")).trim();
  const endereco = String(formData.get("endereco") || "").trim();
  const telefone = String(formData.get("telefone") || "").trim();
  const email = String(formData.get("email") || "").trim();

  if (!nome) throw new Error("Nome/razão social é obrigatório.");
  if (tipo === "pj" && !isValidCnpj(cnpjCpf)) throw new Error("CNPJ inválido.");
  if (tipo === "pf" && !isValidCpf(cnpjCpf)) throw new Error("CPF inválido.");

  const admin = createAdminClient();
  // Salvar aqui sempre exige tipo (pj/pf) + CNPJ/CPF válidos (checado acima),
  // então qualquer save por este form completa o cadastro de um cliente
  // pendente (criado só com nome+telefone no primeiro atendimento).
  const payload = { tipo, cnpj_cpf: cnpjCpf, nome, endereco, telefone, email, status: "completo" as const };

  if (id) {
    const { error } = await admin.from("clientes").update(payload).eq("id", id);
    if (error) throw new Error(mensagemErroCliente(error));
    await registrarAuditoria({ usuarioId: perfil.id, acao: "editar_cliente", entidade: "cliente", entidadeId: id });
    revalidatePath(`/painel/clientes/${id}`);
    const voltar = String(formData.get("voltar") || "");
    redirect(voltar || `/painel/clientes/${id}`);
  } else {
    const { data, error } = await admin.from("clientes").insert(payload).select("id").single();
    if (error) throw new Error(mensagemErroCliente(error));
    revalidatePath("/painel/clientes");
    redirect(`/painel/clientes/${data.id}`);
  }
}

/**
 * Exclusão de verdade (não lógica): o cascade do banco leva junto veículos,
 * agendamentos e testes; propostas ficam, sem o vínculo (set null).
 * Mesma regra de excluirTeste: só gerência, e bloqueada se houver laudo
 * liberado (documento oficial com link de verificação pública).
 * Erros esperados voltam como valor porque o Next oculta em produção a
 * mensagem de erros lançados em server actions.
 */
export async function excluirCliente(id: string): Promise<{ erro: string }> {
  const { perfil } = await requireArea("clientes");
  if (!canExcluirCliente(perfil.role)) return { erro: "Só a gerência pode excluir clientes." };

  const admin = createAdminClient();
  // O cascade chega ao laudo por dois caminhos (veículo e agendamento) — checa ambos.
  const [porVeiculo, porAgendamento] = await Promise.all([
    admin
      .from("laudos")
      .select("id, testes_opacidade!inner(veiculos_maquinas!inner(cliente_id))")
      .eq("testes_opacidade.veiculos_maquinas.cliente_id", id)
      .limit(1),
    admin
      .from("laudos")
      .select("id, testes_opacidade!inner(agendamentos!inner(cliente_id))")
      .eq("testes_opacidade.agendamentos.cliente_id", id)
      .limit(1),
  ]);
  if (porVeiculo.error || porAgendamento.error) {
    return { erro: "Não foi possível verificar os laudos deste cliente. Tente novamente." };
  }
  if (porVeiculo.data.length > 0 || porAgendamento.data.length > 0) {
    return { erro: "Este cliente tem laudo liberado, por isso não é possível excluir o cadastro." };
  }

  const { data: excluido, error } = await admin.from("clientes").delete().eq("id", id).select("nome").maybeSingle();
  if (error) return { erro: "Não foi possível excluir o cliente. Tente novamente." };
  if (!excluido) return { erro: "Cliente não encontrado. Ele pode já ter sido excluído." };

  await registrarAuditoria({
    usuarioId: perfil.id,
    acao: "excluir_cliente",
    entidade: "cliente",
    entidadeId: id,
    detalhes: { nome: excluido.nome },
  });

  revalidatePath("/painel/clientes");
  revalidatePath("/painel/agenda");
  redirect("/painel/clientes");
}

function mensagemErroCliente(error: { code?: string; message: string }) {
  if (error.code === "23505" && error.message.includes("clientes_cnpj_cpf_key")) {
    return "Já existe um cliente cadastrado com esse CNPJ/CPF.";
  }
  return error.message;
}
