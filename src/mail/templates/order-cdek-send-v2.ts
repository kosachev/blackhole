import { escapeHtml } from "./escape-html";

export type OrderCdekSendV2Params = {
  order_number: string;
  track_code: string;
  is_gerdacollection: boolean;
};

export function renderOrderCdekSendV2(params: OrderCdekSendV2Params): string {
  const shopLink = params.is_gerdacollection
    ? `            <a href="https://gerdacollection.ru?utm_source=invoicemail" target="_blank">gerdacollection.ru</a><br />
`
    : `            <a href="https://gerda.msk.ru?utm_source=invoicemail" target="_blank">gerda.msk.ru</a><br />
`;

  return `<html lang="ru">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Подтверждение заказа</title>
    <style>
      body {
        font-family: Arial, sans-serif;
        background-color: #f4f4f4;
        color: #333;
        margin: 0;
        padding: 0;
        -webkit-text-size-adjust: 100%;
      }
      .container {
        width: 100%;
        max-width: 650px;
        min-width: 500px;
        margin: 0px auto;
        background-color: #ffffff;
        border: 1px solid #e0e0e0;
        box-shadow: 0 0 10px rgba(0, 0, 0, 0.1);
        padding: 20px;
        border-radius: 10px;
        box-sizing: border-box;
      }
      .header {
        text-align: center;
        padding-bottom: 20px;
        border-bottom: 1px solid #e0e0e0;
      }
      .header h1 {
        font-size: 24px;
        margin: 0;
        color: #2c3e50;
      }
      .payment-notice {
        font-size: 15px;
        color: #555555;
        text-align: center;
        background-color: rgba(0, 0, 0, 0.05);
        padding: 10px;
        border-radius: 5px;
      }
      .footer {
        text-align: center;
        margin-top: 20px;
        padding-top: 20px;
        border-top: 1px solid #e0e0e0;
        font-size: 14px;
        color: #777;
        word-wrap: break-word;
      }
      .footer a {
        color: #3498db;
        text-decoration: none;
      }
      .footer a:hover {
        text-decoration: underline;
      }
      .styled-button {
        background-color: #3498db;
        color: white;
        border: none;
        padding: 10px 15px;
        font-size: 16px;
        font-family: "Arial", sans-serif;
        border-radius: 5px;
        cursor: pointer;
        transition: background-color 0.3s ease;
        text-decoration: none;
        display: inline-block;
        box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1);
      }
      .styled-button:hover {
        background-color: #2980b9;
      }
      .styled-button:active {
        background-color: #1c5985;
        box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);
      }
      .styled-button:focus {
        outline: none;
        box-shadow: 0 0 0 3px rgba(52, 152, 219, 0.5);
      }
    </style>
  </head>
  <body>
    <div class="container">
      <div class="header">
        <h1>Заказ ${escapeHtml(params.order_number)} отправлен</h1>
      </div>
      <div class="payment-notice">
        Ваш заказ №${escapeHtml(params.order_number)}
        был отправлен, и скоро будет у вас!
        <br />
        Отправляем вам трек-номер
        <strong>${escapeHtml(params.track_code)}</strong>, по которому вы можете следить за вашей посылкой в пути на сайте компании СДЭК
        <a href="https://www.cdek.ru/ru/tracking/" target="_blank">https://www.cdek.ru/</a>
        или просто нажмите на эту кнопку:<br /><br /><br />
        <a
          href="https://www.cdek.ru/ru/tracking/?order_id=${escapeHtml(params.track_code)}"
          target="_blank"
          class="styled-button"
        >Проверить статус</a>
      </div>
      <div class="footer">
        Если у вас возникли вопросы, пожалуйста, свяжитесь с нашей службой поддержки.
        <br />
        С уважением, команда интернет-магазина Gerda
        <p>
          Меховой Салон GERDA<br />
${shopLink}          +7(495)995-58-28<br />
          8(800)333-43-85
        </p>
      </div>
    </div>
  </body>
</html>`;
}
